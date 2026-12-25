// Reads for the hours gap report (lib/hours-gap.ts; migration 0145 — a draft,
// not applied yet).
//
// Every read runs as the given client: the page passes the viewer's own (RLS —
// the Xero copy, the edit log and non-job time are office/admin; a technician
// reads nothing), the weekly email the service role after its cron secret.
// time_entries by named columns only — never rate_override (money). Pages past
// PostgREST's 1000-row cap.
//
// DOLLARS: only when `costs` is asked for AND hours_gap_costs() answers — the
// database refuses anyone but an active director. Pages never ask for a
// non-director.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "./fetch-all-rows";
import { dateKeyInBusinessTZ, shiftDateKey } from "./date";
import { businessDayRange } from "./scheduling";
import {
  buildHoursGap,
  completedPeriods,
  mainCalendar,
  payPeriodFor,
  type ClockEntry,
  type EmployeeLink,
  type HoursGapReport,
  type PayCalendar,
  type PayPeriod,
  type PayRunRow,
  type PayslipHoursRow,
  type StaffRef,
  type TimesheetDayRow,
} from "./hours-gap";

const MISSING = new Set(["42P01", "PGRST205", "42703", "PGRST204", "42883", "PGRST202"]);

export interface HoursGapState {
  last_sync_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
}

export interface XeroEmployeeRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  calendar_id: string | null;
  is_current: boolean;
  staff_id: string | null;
}

interface RawData {
  calendar: (PayCalendar & { id: string }) | null;
  employees: XeroEmployeeRow[];
  links: EmployeeLink[];
  staff: StaffRef[];
  timesheetDays: TimesheetDayRow[];
  payRuns: PayRunRow[];
  payslips: PayslipHoursRow[];
  entries: ClockEntry[];
  flagPct: number;
  state: HoursGapState;
}

export type HoursGapFailure = { ok: false; missing: boolean };

class Missing extends Error {}

function rows<T>(res: { data: unknown; error: { code?: string; message?: string } | null }, what: string): T[] {
  if (res.error) {
    if (res.error.code && MISSING.has(res.error.code)) throw new Missing(what);
    throw new Error(`${what}: ${res.error.message ?? "failed"}`);
  }
  return (res.data ?? []) as T[];
}

function all<T>(r: Awaited<ReturnType<typeof fetchAllRows<T>>>, what: string): T[] {
  if (!r.ok) {
    if (r.code && MISSING.has(r.code)) throw new Missing(what);
    throw new Error(`${what}: ${r.error}`);
  }
  return r.rows;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The pay calendar the report follows (the one most current employees are on). */
async function loadCalendar(db: SupabaseClient): Promise<{ calendar: (PayCalendar & { id: string }) | null; employees: XeroEmployeeRow[] }> {
  const [cals, emps] = await Promise.all([
    db.from("xero_pay_calendars").select("id, calendar_type, start_date"),
    db.from("xero_payroll_employees").select("id, first_name, last_name, calendar_id, is_current, staff_id"),
  ]);
  const calendars = rows<PayCalendar & { id: string }>(cals, "xero_pay_calendars");
  const employees = rows<XeroEmployeeRow>(emps, "xero_payroll_employees");
  return { calendar: mainCalendar(calendars, employees.filter((e) => e.is_current).map((e) => e.calendar_id)), employees };
}

async function loadRaw(db: SupabaseClient, from: string, to: string, base: { calendar: (PayCalendar & { id: string }) | null; employees: XeroEmployeeRow[] }): Promise<RawData> {
  const fromIso = businessDayRange(shiftDateKey(from, -1)).dayStartIso; // a day early: entries running over midnight
  const toIso = businessDayRange(to).dayEndIso;

  const [sheetRes, runsRes, settingsRes, stateRes, entriesRes, nonJobRes] = await Promise.all([
    fetchAllRows<any>((count) =>
      db
        .from("xero_timesheet_hours")
        .select("timesheet_id, xero_employee_id, work_date, status, work_hours, leave_hours, holiday_hours, other_hours", count)
        .gte("work_date", from)
        .lte("work_date", to)
        .order("work_date")
        .order("timesheet_id") as never
    ),
    db.from("xero_pay_runs").select("id, period_start, period_end, status").lte("period_start", to).gte("period_end", from),
    db.from("hours_gap_settings").select("flag_pct").maybeSingle(),
    db.from("hours_gap_state").select("last_sync_at, last_ok_at, last_error").maybeSingle(),
    fetchAllRows<any>((count) =>
      db
        .from("time_entries")
        .select("id, job_id, staff_id, clock_in, clock_out", count)
        .gte("clock_in", fromIso)
        .lt("clock_in", toIso)
        .order("clock_in")
        .order("id") as never
    ),
    fetchAllRows<any>((count) =>
      db
        .from("non_job_time")
        .select("id, staff_id, code, clock_in, clock_out", count)
        .gte("clock_in", fromIso)
        .lt("clock_in", toIso)
        .order("clock_in")
        .order("id") as never
    ),
  ]);

  // Entries still open from before the window (a missing clock-off) count too.
  const [openJobRes, openNonJobRes] = await Promise.all([
    db.from("time_entries").select("id, job_id, staff_id, clock_in, clock_out").is("clock_out", null).lt("clock_in", fromIso).limit(500),
    db.from("non_job_time").select("id, staff_id, code, clock_in, clock_out").is("clock_out", null).lt("clock_in", fromIso).limit(500),
  ]);

  const timesheetDays: TimesheetDayRow[] = all<any>(sheetRes, "xero_timesheet_hours").map((r) => ({
    timesheet_id: r.timesheet_id,
    xero_employee_id: r.xero_employee_id,
    work_date: r.work_date,
    status: r.status,
    work: num(r.work_hours),
    leave: num(r.leave_hours),
    holiday: num(r.holiday_hours),
    other: num(r.other_hours),
  }));
  const payRuns = rows<PayRunRow>(runsRes, "xero_pay_runs");
  const payslips: PayslipHoursRow[] = [];
  const postedIds = payRuns.filter((r) => r.status === "POSTED").map((r) => r.id);
  for (let i = 0; i < postedIds.length; i += 50) {
    const res = await db
      .from("xero_payslip_hours")
      .select("pay_run_id, xero_employee_id, work_hours, leave_hours, holiday_hours, other_hours")
      .eq("fetched", true)
      .in("pay_run_id", postedIds.slice(i, i + 50));
    for (const r of rows<any>(res, "xero_payslip_hours")) {
      payslips.push({ pay_run_id: r.pay_run_id, xero_employee_id: r.xero_employee_id, work: num(r.work_hours), leave: num(r.leave_hours), holiday: num(r.holiday_hours), other: num(r.other_hours) });
    }
  }

  const job = [...all<any>(entriesRes, "time_entries"), ...rows<any>(openJobRes, "time_entries")];
  const nonJob = [...all<any>(nonJobRes, "non_job_time"), ...rows<any>(openNonJobRes, "non_job_time")];
  const entries: ClockEntry[] = [
    ...job.map((e) => ({ id: e.id, staff_id: e.staff_id, kind: "job" as const, clock_in: e.clock_in, clock_out: e.clock_out, job_id: e.job_id })),
    ...nonJob.map((e) => ({ id: e.id, staff_id: e.staff_id, kind: "non_job" as const, clock_in: e.clock_in, clock_out: e.clock_out, code: e.code })),
  ];

  const staffIds = [...new Set([...entries.map((e) => e.staff_id), ...base.employees.map((e) => e.staff_id).filter((x): x is string => !!x)])];
  const staff: StaffRef[] = [];
  for (let i = 0; i < staffIds.length; i += 100) {
    const res = await db.from("profiles").select("id, full_name").in("id", staffIds.slice(i, i + 100));
    staff.push(...rows<StaffRef>(res, "profiles"));
  }

  const settings = settingsRes.error ? null : (settingsRes.data as { flag_pct: number } | null);
  if (settingsRes.error && MISSING.has(settingsRes.error.code ?? "")) throw new Missing("hours_gap_settings");
  const state = (stateRes.data as HoursGapState | null) ?? { last_sync_at: null, last_ok_at: null, last_error: null };

  const links: EmployeeLink[] = base.employees
    .filter((e) => e.is_current)
    .map((e) => ({ xero_employee_id: e.id, staff_id: e.staff_id, name: [e.first_name, e.last_name].filter(Boolean).join(" ") || "Unnamed" }));

  return { calendar: base.calendar, employees: base.employees, links, staff, timesheetDays, payRuns, payslips, entries, flagPct: num(settings?.flag_pct ?? 5), state };
}

/** Director only: hourly rate per staff member and the on-cost %. Null when refused. */
async function loadCosts(db: SupabaseClient): Promise<{ rates: Map<string, number>; onCostPct: number } | null> {
  const { data, error } = await db.rpc("hours_gap_costs");
  if (error || !Array.isArray(data)) return null;
  const list = data as { staff_id: string; hourly: number | string; on_cost_pct: number | string | null }[];
  return {
    rates: new Map(list.map((r) => [r.staff_id, num(r.hourly)])),
    onCostPct: num(list[0]?.on_cost_pct ?? 0),
  };
}

export interface LoadOptions {
  from: string;
  to: string;
  /** Defaults to the viewer's own client. */
  db?: SupabaseClient;
  /** Ask for dollars — only for a director; the database refuses anyone else. */
  costs?: boolean;
  todayKey?: string;
  nowIso?: string;
}

async function defaultClient(): Promise<SupabaseClient> {
  const { createClient } = await import("./supabase/server");
  return (await createClient()) as unknown as SupabaseClient;
}

/**
 * The hours gap over any date range (a pay week, or a month for the monthly
 * report and leave reports). One report: totals, people, problems.
 */
export async function loadHoursGap(opts: LoadOptions): Promise<({ ok: true; report: HoursGapReport; state: HoursGapState; flagPct: number }) | HoursGapFailure> {
  const db = opts.db ?? (await defaultClient());
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const todayKey = opts.todayKey ?? dateKeyInBusinessTZ(nowIso);
  try {
    const base = await loadCalendar(db);
    const raw = await loadRaw(db, opts.from, opts.to, base);
    const costs = opts.costs ? await loadCosts(db) : null;
    const report = buildHoursGap({ ...raw, period: { start: opts.from, end: opts.to }, todayKey, nowIso, costs });
    return { ok: true, report, state: raw.state, flagPct: raw.flagPct };
  } catch (err) {
    if (err instanceof Missing) return { ok: false, missing: true };
    console.error("hours gap: load failed", err instanceof Error ? err.message : err);
    return { ok: false, missing: false };
  }
}

export interface HoursGapWeeks {
  ok: true;
  calendar: (PayCalendar & { id: string }) | null;
  periods: PayPeriod[];
  /** One report per period, oldest first; the last is the one asked for. */
  reports: HoursGapReport[];
  current: HoursGapReport;
  unmatchedEmployees: { id: string; name: string }[];
  /** Xero employees with a timesheet in the last 8 periods (they must be approved before the email). */
  recentlyOnTimesheets: Set<string>;
  state: HoursGapState;
  flagPct: number;
  withCosts: boolean;
}

/**
 * The report screen and the weekly email: the pay period starting `weekStart`
 * (default: the latest completed one) and the `count - 1` before it, on the
 * Xero pay calendar.
 */
export async function loadHoursGapWeeks(opts: { db?: SupabaseClient; weekStart?: string | null; count?: number; costs?: boolean; todayKey?: string; nowIso?: string }): Promise<HoursGapWeeks | HoursGapFailure> {
  const db = opts.db ?? (await defaultClient());
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const todayKey = opts.todayKey ?? dateKeyInBusinessTZ(nowIso);
  const count = opts.count ?? 8;
  try {
    const base = await loadCalendar(db);
    const anchor = opts.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(opts.weekStart) ? payPeriodFor(base.calendar, opts.weekStart) : null;
    const periods = anchor
      ? completedPeriods(base.calendar, shiftDateKey(anchor.end, 1), count)
      : completedPeriods(base.calendar, todayKey, count);
    const raw = await loadRaw(db, periods[0].start, periods[periods.length - 1].end, base);
    const costs = opts.costs ? await loadCosts(db) : null;
    const reports = periods.map((period) => buildHoursGap({ ...raw, period, todayKey, nowIso, costs }));
    const recentlyOnTimesheets = new Set(raw.timesheetDays.filter((t) => !t.timesheet_id.startsWith("leave:")).map((t) => t.xero_employee_id));
    return {
      ok: true,
      calendar: base.calendar,
      periods,
      reports,
      current: reports[reports.length - 1],
      unmatchedEmployees: base.employees
        .filter((e) => e.is_current && !e.staff_id)
        .map((e) => ({ id: e.id, name: [e.first_name, e.last_name].filter(Boolean).join(" ") || "Unnamed" })),
      recentlyOnTimesheets,
      state: raw.state,
      flagPct: raw.flagPct,
      withCosts: !!costs,
    };
  } catch (err) {
    if (err instanceof Missing) return { ok: false, missing: true };
    console.error("hours gap: load failed", err instanceof Error ? err.message : err);
    return { ok: false, missing: false };
  }
}

/** Active directors' emails — the weekly email's recipients. Read from profiles; none in source. */
export async function loadDirectorEmails(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from("profiles").select("email").eq("is_director", true).eq("is_active", true);
  if (error) throw new Error(`profiles: ${error.message}`);
  return [...new Set(((data ?? []) as { email: string | null }[]).map((r) => r.email?.trim()).filter((e): e is string => !!e && e.includes("@")))];
}
