// Xero Payroll (AU) hours → the hours gap report's copy (migration 0145 — a
// draft, not applied yet).
//
// Reads, for the last SYNC_PERIODS_BACK pay periods: pay calendars, current
// employees (paired with app staff by the import's own matchStaff — an earlier
// link, then email, then exact name), timesheets, approved leave, pay runs and
// — once a run is POSTED — its payslips' hours. HOURS ONLY are stored: never a
// wage, rate, tax or super figure.
//
// Payslips are one Xero call each, so a run reads at most MAX_PAYSLIPS_PER_RUN
// and the next run carries on: a payslip row exists (fetched = false) once its
// pay run has been listed, and is filled when read — the missing rows are the
// cursor.
//
// `db` is the SERVICE ROLE — call only after the route's guard (cron secret or
// office/admin). staff_cost_profiles is admin-only, and the Xero copy is
// written by the service role alone.

import type { SupabaseClient } from "@supabase/supabase-js";
import { matchStaff, xeroDate, type XeroEmployee, type XeroEarningsRate, type XeroLeaveType } from "@/lib/xero-payroll";
import { PayrollAccessError, listCurrentEmployees, payrollReader, readLeave, type PayrollReader } from "@/lib/xero-payroll-import";
import {
  completedPeriods,
  leaveDayRows,
  mainCalendar,
  payslipHours,
  timesheetDayRows,
  type TimesheetDayRow,
  type XeroPayslip,
  type XeroTimesheet,
} from "@/lib/hours-gap";

export const HOURS_SCOPES = ["payroll.timesheets.read", "payroll.payruns.read", "payroll.payslip.read"] as const;
export const HOURS_SCOPE_SENTENCE = "Reconnect Xero (Settings → Xero) to allow reading timesheets and pay runs.";
export const NOT_CONNECTED_SENTENCE = "Xero isn't connected — connect it in Settings first.";
export const SYNC_FAILED_SENTENCE = "Couldn't read timesheets from Xero. Try again in a few minutes.";

/** How many pay periods back the sync reads (and keeps current). */
export const SYNC_PERIODS_BACK = 10;
/** Payslips read per run (one Xero call each; Xero allows 60 a minute). */
export const MAX_PAYSLIPS_PER_RUN = 25;

const PAGE = 100;
const MAX_PAGES = 20;

/** Thrown when Xero hasn't granted the timesheet / pay run access. Its message is safe to show. */
export class HoursAccessError extends Error {
  constructor() {
    super(HOURS_SCOPE_SENTENCE);
  }
}

export interface HoursSyncResult {
  employees: number;
  matched: number;
  timesheetDays: number;
  payRuns: number;
  payslipsRead: number;
  payslipsLeft: number;
}

export interface HoursSyncDeps {
  reader?: () => Promise<PayrollReader>;
  now?: () => Date;
}

const chunk = <T,>(items: T[], size = 200): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function check(res: { error: { message?: string } | null }, what: string) {
  if (res.error) throw new Error(`${what}: ${res.error.message ?? "failed"}`);
}

/** A day row as stored: hour columns only. */
export function timesheetRow(r: TimesheetDayRow, stamp: string) {
  return {
    timesheet_id: r.timesheet_id,
    xero_employee_id: r.xero_employee_id,
    work_date: r.work_date,
    status: r.status,
    work_hours: r.work,
    leave_hours: r.leave,
    holiday_hours: r.holiday,
    other_hours: r.other,
    synced_at: stamp,
  };
}

async function setState(db: SupabaseClient, patch: Record<string, unknown>) {
  const { error } = await db.from("hours_gap_state").upsert({ id: true, ...patch });
  if (error) console.error("hours gap: state not saved", error.message);
}

/** Xero's `where` clause for timesheets / pay runs ending on or after a day. */
export function endsFromClause(field: string, dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return `${field}>=DateTime(${y},${m},${d})`;
}

async function readPages<T>(reader: PayrollReader, what: string, key: string, fetch: (page: number) => Promise<{ body: unknown }>): Promise<{ items: T[]; complete: boolean }> {
  const items: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await reader.call(what, () => fetch(page) as Promise<{ body: unknown }>);
    const batch = (((body as Record<string, unknown>)?.[key] ?? []) as T[]) ?? [];
    items.push(...batch);
    if (batch.length < PAGE) return { items, complete: true };
  }
  return { items, complete: false };
}

export async function syncHoursFromXero(db: SupabaseClient, todayKey: string, deps: HoursSyncDeps = {}): Promise<HoursSyncResult> {
  const now = deps.now ?? (() => new Date());
  await setState(db, { last_sync_at: now().toISOString() });
  try {
    const result = await runSync(db, todayKey, deps);
    await setState(db, { last_ok_at: now().toISOString(), last_error: null });
    return result;
  } catch (err) {
    if (err instanceof PayrollAccessError || err instanceof HoursAccessError) {
      await setState(db, { last_error: HOURS_SCOPE_SENTENCE });
      throw new HoursAccessError();
    }
    const notConnected = err instanceof Error && err.message === "Xero not connected";
    await setState(db, { last_error: notConnected ? NOT_CONNECTED_SENTENCE : SYNC_FAILED_SENTENCE });
    throw err;
  }
}

async function runSync(db: SupabaseClient, todayKey: string, deps: HoursSyncDeps): Promise<HoursSyncResult> {
  const reader = await (deps.reader ?? (() => payrollReader(HOURS_SCOPES, HOURS_SCOPE_SENTENCE)))();
  const { xero, tenantId, call } = reader;
  const api = xero.payrollAUApi as any;
  const stamp = new Date().toISOString();

  // 1. Pay calendars.
  const calBody = await call("pay calendars", () => api.getPayrollCalendars(tenantId));
  const calendars = (((calBody as any)?.payrollCalendars ?? []) as any[])
    .map((c) => ({ id: c.payrollCalendarID as string, name: (c.name ?? null) as string | null, calendar_type: String(c.calendarType ?? "WEEKLY").toUpperCase(), start_date: xeroDate(c.startDate) }))
    .filter((c): c is { id: string; name: string | null; calendar_type: string; start_date: string } => !!c.id && !!c.start_date);
  if (calendars.length) check(await db.from("xero_pay_calendars").upsert(calendars.map((c) => ({ ...c, synced_at: stamp }))), "xero_pay_calendars");

  // 2. Employees, paired with app staff.
  const employees = (await listCurrentEmployees(reader, todayKey)) as XeroEmployee[];
  const [profilesRes, costRes] = await Promise.all([
    db.from("profiles").select("id, full_name, email").eq("is_active", true),
    db.from("staff_cost_profiles").select("staff_id, xero_employee_id"),
  ]);
  check(profilesRes, "profiles");
  check(costRes, "staff_cost_profiles");
  const linkByStaff = new Map(((costRes.data ?? []) as any[]).map((c) => [c.staff_id as string, (c.xero_employee_id ?? null) as string | null]));
  const staff = ((profilesRes.data ?? []) as any[]).map((p) => ({
    id: p.id as string,
    full_name: p.full_name as string | null,
    email: p.email as string | null,
    xero_employee_id: linkByStaff.get(p.id) ?? null,
  }));
  const { matches } = matchStaff(employees, staff);
  const matchByEmployee = new Map(matches.map((m) => [m.employee.employeeID!, m]));
  const employeeRows = employees.map((e) => {
    const m = matchByEmployee.get(e.employeeID!);
    return {
      id: e.employeeID!,
      first_name: e.firstName ?? null,
      last_name: e.lastName ?? null,
      email: e.email ?? null,
      calendar_id: e.payrollCalendarID ?? null,
      is_current: true,
      staff_id: m?.staff.id ?? null,
      match_how: m?.how ?? null,
      synced_at: stamp,
    };
  });
  if (employeeRows.length) {
    check(await db.from("xero_payroll_employees").upsert(employeeRows), "xero_payroll_employees");
    const gone = await db
      .from("xero_payroll_employees")
      .update({ is_current: false })
      .not("id", "in", `(${employeeRows.map((r) => `"${r.id}"`).join(",")})`);
    check(gone, "xero_payroll_employees");
  }
  const employeeIds = new Set(employees.map((e) => e.employeeID));

  // 3. The window, on the main pay calendar.
  const cal = mainCalendar(calendars, employees.map((e) => e.payrollCalendarID));
  const windowStart = completedPeriods(cal, todayKey, SYNC_PERIODS_BACK)[0].start;

  // 4. Earnings rates and leave types (names and kinds only — never a rate).
  const items = await call("pay items", () => api.getPayItems(tenantId));
  const earningsRates = (((items as any)?.payItems?.earningsRates ?? []) as XeroEarningsRate[]).map((r) => ({
    earningsRateID: r.earningsRateID,
    name: r.name,
    earningsType: r.earningsType,
  }));
  const leaveTypes = ((items as any)?.payItems?.leaveTypes ?? []) as XeroLeaveType[];

  // 5. Timesheets and leave → day rows.
  const sheets = await readPages<XeroTimesheet>(reader, "timesheets", "timesheets", (page) =>
    api.getTimesheets(tenantId, undefined, endsFromClause("EndDate", windowStart), undefined, page)
  );
  const rows: TimesheetDayRow[] = [];
  for (const ts of sheets.items) {
    if (!employeeIds.has(ts.employeeID)) continue;
    rows.push(...timesheetDayRows(ts, xeroDate(ts.startDate), earningsRates));
  }
  const leave = await readLeave(reader, leaveTypes, windowStart, employeeIds);
  for (const l of leave.leave) rows.push(...leaveDayRows(l));
  const inWindow = rows.filter((r) => r.work_date >= windowStart);

  if (sheets.complete && leave.complete) {
    check(await db.from("xero_timesheet_hours").delete().gte("work_date", windowStart), "xero_timesheet_hours");
  }
  for (const part of chunk(inWindow)) {
    check(await db.from("xero_timesheet_hours").upsert(part.map((r) => timesheetRow(r, stamp))), "xero_timesheet_hours");
  }

  // 6. Pay runs.
  const runs = await readPages<any>(reader, "pay runs", "payRuns", (page) => api.getPayRuns(tenantId, undefined, undefined, undefined, page));
  const runRows = runs.items
    .map((r) => ({
      id: r.payRunID as string,
      calendar_id: (r.payrollCalendarID ?? null) as string | null,
      period_start: xeroDate(r.payRunPeriodStartDate),
      period_end: xeroDate(r.payRunPeriodEndDate),
      status: String(r.payRunStatus ?? "DRAFT").toUpperCase(),
    }))
    .filter((r): r is { id: string; calendar_id: string | null; period_start: string; period_end: string; status: string } => !!r.id && !!r.period_start && !!r.period_end && r.period_end >= windowStart);
  const known = new Map<string, boolean>();
  if (runRows.length) {
    const existing = await db.from("xero_pay_runs").select("id, payslips_listed").in("id", runRows.map((r) => r.id));
    check(existing, "xero_pay_runs");
    for (const r of (existing.data ?? []) as any[]) known.set(r.id, !!r.payslips_listed);
    const runsSaved = await db.from("xero_pay_runs").upsert(runRows.map((r) => ({ ...r, payslips_listed: known.get(r.id) ?? false, synced_at: stamp })));
    check(runsSaved, "xero_pay_runs");
  }

  // 7. Payslips of posted runs: list each run's payslips once, then read them a few a run.
  let budget = MAX_PAYSLIPS_PER_RUN;
  const posted = runRows.filter((r) => r.status === "POSTED");
  for (const run of posted) {
    if (known.get(run.id) || budget <= 0) continue;
    budget--;
    const body = await call("a pay run", () => api.getPayRun(tenantId, run.id));
    const payslips = (((body as any)?.payRuns?.[0]?.payslips ?? []) as any[]).filter((p) => p.payslipID && p.employeeID);
    if (payslips.length) {
      const listed = await db
        .from("xero_payslip_hours")
        .upsert(payslips.map((p) => ({ payslip_id: p.payslipID, pay_run_id: run.id, xero_employee_id: p.employeeID, synced_at: stamp })), { onConflict: "payslip_id", ignoreDuplicates: true });
      check(listed, "xero_payslip_hours");
    }
    check(await db.from("xero_pay_runs").update({ payslips_listed: true }).eq("id", run.id), "xero_pay_runs");
  }

  let payslipsRead = 0;
  let payslipsLeft = 0;
  if (posted.length) {
    const pending = await db
      .from("xero_payslip_hours")
      .select("payslip_id")
      .eq("fetched", false)
      .in("pay_run_id", posted.map((r) => r.id))
      .order("payslip_id");
    check(pending, "xero_payslip_hours");
    const ids = ((pending.data ?? []) as { payslip_id: string }[]).map((r) => r.payslip_id);
    for (const id of ids) {
      if (budget <= 0) break;
      budget--;
      const body = await call("a payslip", () => api.getPayslip(tenantId, id));
      const slip = ((body as any)?.payslip ?? {}) as XeroPayslip;
      const h = payslipHours(slip, earningsRates);
      const saved = await db
        .from("xero_payslip_hours")
        .update({ fetched: true, work_hours: h.work, leave_hours: h.leave, holiday_hours: h.holiday, other_hours: h.other, synced_at: stamp })
        .eq("payslip_id", id);
      check(saved, "xero_payslip_hours");
      payslipsRead++;
    }
    payslipsLeft = ids.length - payslipsRead;
  }

  return {
    employees: employees.length,
    matched: matches.length,
    timesheetDays: inWindow.length,
    payRuns: runRows.length,
    payslipsRead,
    payslipsLeft,
  };
}
