// Hours gap report (Justin, Dec 2026): per person per pay week, the hours we
// PAID (Xero timesheets, leave and public holidays) against the hours CLOCKED
// TO JOBS in the app — the gap, in hours and (for the director only) dollars.
//
// Pure: no network, no database. lib/xero-hours-sync.ts fills the Xero copy
// (migration 0145 — a draft, not applied yet), lib/hours-gap-data.ts reads
// it with the app's clocks and hands both to buildHoursGap here.
//
//   worked paid = paid − leave − public holidays   (the timesheet's work hours)
//   gap         = worked paid − job hours           (negative: more clocked than paid)
//   gap %       = gap ÷ worked paid
//   gap $       = gap × hourly rate × (1 + on-cost %)   (director only)
//
// Job hours are time_entries clocked to a job — work AND travel (travel clocked
// to a job is job time). Non-job time (yard, supplier pickups, training …) is
// its own clock: shown beside, it explains the gap but is never job hours.
//
// Melbourne days throughout: an entry is split at Melbourne midnight, never
// bucketed by its clock-on alone.

import { dateKeyInBusinessTZ, shiftDateKey } from "./date";
import { businessDayRange } from "./scheduling";

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Non-job codes
// ---------------------------------------------------------------------------

export const NON_JOB_CODES = [
  { code: "yard_loading", label: "Yard / loading" },
  { code: "travel", label: "Travel (not to a job)" },
  { code: "supplier_pickup", label: "Supplier pickup" },
  { code: "rework_warranty", label: "Rework / warranty" },
  { code: "training_toolbox", label: "Training / toolbox" },
  { code: "vehicle_maintenance", label: "Vehicle / plant maintenance" },
] as const;

export type NonJobCode = (typeof NON_JOB_CODES)[number]["code"];

export function nonJobLabel(code: string): string {
  return NON_JOB_CODES.find((c) => c.code === code)?.label ?? code;
}

export function isNonJobCode(code: unknown): code is NonJobCode {
  return typeof code === "string" && NON_JOB_CODES.some((c) => c.code === code);
}

// ---------------------------------------------------------------------------
// Pay periods on the Xero pay calendar
// ---------------------------------------------------------------------------

export interface PayCalendar {
  calendar_type: string; // WEEKLY | FORTNIGHTLY | FOURWEEKLY | MONTHLY | TWICEMONTHLY | QUARTERLY
  start_date: string; // YYYY-MM-DD, the first day of a pay period
}

export interface PayPeriod {
  start: string; // first day, inclusive
  end: string; // last day, inclusive
}

const dayNumber = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

export function daysBetween(fromKey: string, toKey: string): number {
  return dayNumber(toKey) - dayNumber(fromKey);
}

function periodDays(cal: PayCalendar | null): number | null {
  switch ((cal?.calendar_type ?? "WEEKLY").toUpperCase()) {
    case "WEEKLY":
      return 7;
    case "FORTNIGHTLY":
      return 14;
    case "FOURWEEKLY":
      return 28;
    default:
      return null; // monthly-style: calendar months
  }
}

/**
 * The pay period holding `dateKey`. Weekly / fortnightly / four-weekly periods
 * repeat from the calendar's start date; monthly-style calendars use calendar
 * months. No calendar → Monday-to-Sunday weeks.
 */
export function payPeriodFor(cal: PayCalendar | null, dateKey: string): PayPeriod {
  const len = periodDays(cal);
  if (len === null) {
    const start = `${dateKey.slice(0, 7)}-01`;
    const [y, m] = dateKey.split("-").map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    return { start, end: shiftDateKey(next, -1) };
  }
  // No calendar: anchor on a known Monday.
  const anchor = cal?.start_date ?? "2024-01-01";
  const offset = daysBetween(anchor, dateKey);
  const k = Math.floor(offset / len);
  const start = shiftDateKey(anchor, k * len);
  return { start, end: shiftDateKey(start, len - 1) };
}

/** The `count` most recent pay periods that have ENDED before `todayKey`, oldest first. */
export function completedPeriods(cal: PayCalendar | null, todayKey: string, count: number): PayPeriod[] {
  const out: PayPeriod[] = [];
  let p = payPeriodFor(cal, todayKey);
  for (let i = 0; i < count; i++) {
    p = payPeriodFor(cal, shiftDateKey(p.start, -1));
    out.unshift(p);
  }
  return out;
}

export function periodDates(p: PayPeriod): string[] {
  const n = daysBetween(p.start, p.end);
  return Array.from({ length: n + 1 }, (_, i) => shiftDateKey(p.start, i));
}

/** Pick the calendar most current employees are on (else the first). */
export function mainCalendar<T extends { id: string }>(calendars: T[], employeeCalendarIds: (string | null | undefined)[]): T | null {
  if (!calendars.length) return null;
  const counts = new Map<string, number>();
  for (const id of employeeCalendarIds) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...calendars].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))[0];
}

// ---------------------------------------------------------------------------
// Classifying Xero hours
// ---------------------------------------------------------------------------

export type HoursCategory = "work" | "leave" | "holiday" | "other";

export interface EarningsRateInfo {
  earningsRateID?: string;
  name?: string;
  earningsType?: string;
}

/**
 * Ordinary and overtime earnings are hours at work; a rate named "public
 * holiday" is a public holiday; paid parental leave / workers comp count as
 * leave; anything else (allowances, bonuses — units, not hours) is "other",
 * which is never paid hours.
 */
export function classifyEarningsRate(rate: EarningsRateInfo | undefined): HoursCategory {
  if (!rate) return "other";
  if (/public\s*holiday/i.test(rate.name ?? "")) return "holiday";
  const t = (rate.earningsType ?? "").toUpperCase();
  if (t === "ORDINARYTIMEEARNINGS" || t === "OVERTIMEEARNINGS") return "work";
  if (t === "PAIDPARENTALLEAVE" || t === "WORKERSCOMPENSATION") return "leave";
  return "other";
}

export interface DayHours {
  work: number;
  leave: number;
  holiday: number;
  other: number;
}

export const emptyHours = (): DayHours => ({ work: 0, leave: 0, holiday: 0, other: 0 });

export function paidOf(h: DayHours): number {
  return round2(h.work + h.leave + h.holiday);
}

export interface XeroTimesheet {
  timesheetID?: string;
  employeeID?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  timesheetLines?: { earningsRateID?: string; numberOfUnits?: number[] }[];
}

export interface TimesheetDayRow extends DayHours {
  timesheet_id: string;
  xero_employee_id: string;
  work_date: string;
  status: string;
}

/** One row per day of a timesheet: numberOfUnits[i] is day i from its start date. */
export function timesheetDayRows(ts: XeroTimesheet, startDate: string | null, rates: EarningsRateInfo[]): TimesheetDayRow[] {
  if (!ts.timesheetID || !ts.employeeID || !startDate) return [];
  const byId = new Map(rates.map((r) => [r.earningsRateID, r]));
  const days = new Map<string, DayHours>();
  for (const line of ts.timesheetLines ?? []) {
    const cat = classifyEarningsRate(byId.get(line.earningsRateID));
    (line.numberOfUnits ?? []).forEach((units, i) => {
      const v = Number(units);
      if (!Number.isFinite(v) || v === 0) return;
      const date = shiftDateKey(startDate, i);
      const h = days.get(date) ?? emptyHours();
      h[cat] = round2(h[cat] + v);
      days.set(date, h);
    });
  }
  return [...days.entries()].map(([work_date, h]) => ({
    timesheet_id: ts.timesheetID!,
    xero_employee_id: ts.employeeID!,
    work_date,
    status: (ts.status ?? "DRAFT").toUpperCase(),
    ...h,
  }));
}

/**
 * Approved leave as day rows (id `leave:<application id>`), spread evenly over
 * its weekdays (a weekend-only range over those days). Public holiday leave
 * types are holidays; unpaid leave isn't paid hours, so it is left out.
 */
export function leaveDayRows(leave: {
  xeroLeaveApplicationId: string;
  xeroEmployeeId: string;
  start: string;
  end: string;
  hours: number;
  leaveType: string;
  unpaid?: boolean;
}): TimesheetDayRow[] {
  if (leave.unpaid || !(leave.hours > 0) || leave.end < leave.start) return [];
  const all = periodDates({ start: leave.start, end: leave.end });
  const weekdays = all.filter((d) => {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    return dow !== 0 && dow !== 6;
  });
  const days = weekdays.length ? weekdays : all;
  const per = round2(leave.hours / days.length);
  const holiday = leave.leaveType === "public_holiday";
  return days.map((work_date) => ({
    timesheet_id: `leave:${leave.xeroLeaveApplicationId}`,
    xero_employee_id: leave.xeroEmployeeId,
    work_date,
    status: "APPROVED",
    work: 0,
    leave: holiday ? 0 : per,
    holiday: holiday ? per : 0,
    other: 0,
  }));
}

export interface XeroPayslip {
  payslipID?: string;
  employeeID?: string;
  earningsLines?: { earningsRateID?: string; numberOfUnits?: number }[];
  timesheetEarningsLines?: { earningsRateID?: string; numberOfUnits?: number }[];
  leaveEarningsLines?: { numberOfUnits?: number; payOutType?: string }[];
}

/** A payslip's HOURS by category. Cashed-out leave isn't time off, so it is left out. Never wages. */
export function payslipHours(p: XeroPayslip, rates: EarningsRateInfo[]): DayHours {
  const byId = new Map(rates.map((r) => [r.earningsRateID, r]));
  const h = emptyHours();
  for (const line of [...(p.earningsLines ?? []), ...(p.timesheetEarningsLines ?? [])]) {
    const v = Number(line.numberOfUnits);
    if (!Number.isFinite(v)) continue;
    const cat = classifyEarningsRate(byId.get(line.earningsRateID));
    h[cat] = round2(h[cat] + v);
  }
  for (const line of p.leaveEarningsLines ?? []) {
    if ((line.payOutType ?? "").toUpperCase() === "CASHEDOUT") continue;
    const v = Number(line.numberOfUnits);
    if (Number.isFinite(v)) h.leave = round2(h.leave + v);
  }
  return h;
}

export const APPROVED_STATUSES = new Set(["APPROVED", "PROCESSED"]);

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

export interface ClockEntry {
  id: string;
  staff_id: string;
  kind: "job" | "non_job";
  clock_in: string;
  clock_out: string | null;
  /** non_job_time code; null for job time. */
  code?: string | null;
  job_id?: string | null;
}

/** Hours of an entry on each Melbourne day it touches. An open entry runs to `nowIso`. */
export function splitByDay(e: Pick<ClockEntry, "clock_in" | "clock_out">, nowIso: string): { date: string; hours: number }[] {
  const start = Date.parse(e.clock_in);
  const end = Date.parse(e.clock_out ?? nowIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const out: { date: string; hours: number }[] = [];
  let day = dateKeyInBusinessTZ(new Date(start));
  for (let guard = 0; guard < 400; guard++) {
    const { dayStartIso, dayEndIso } = businessDayRange(day);
    const a = Math.max(start, Date.parse(dayStartIso));
    const b = Math.min(end, Date.parse(dayEndIso));
    if (b > a) out.push({ date: day, hours: round2((b - a) / 3_600_000) });
    if (Date.parse(dayEndIso) >= end) break;
    day = shiftDateKey(day, 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gap maths
// ---------------------------------------------------------------------------

export interface GapFigures {
  gap: number;
  gapPct: number | null;
  flagged: boolean;
}

export function gapFigures(workedPaid: number, jobHours: number, flagPct: number): GapFigures {
  const gap = round2(workedPaid - jobHours);
  const gapPct = workedPaid > 0 ? Math.round((gap / workedPaid) * 1000) / 10 : null;
  const flagged = gapPct === null ? jobHours > 0 : Math.abs(gapPct) > flagPct;
  return { gap, gapPct, flagged };
}

export function gapDollars(gap: number, hourly: number, onCostPct: number): number {
  return round2(gap * hourly * (1 + onCostPct / 100));
}

// ---------------------------------------------------------------------------
// Data problems — listed, never fixed
// ---------------------------------------------------------------------------

export type ProblemKind = "missing_clock_off" | "overlap" | "long_shift" | "paid_no_clock" | "clock_no_paid" | "payslip_mismatch";

export const PROBLEM_LABELS: Record<ProblemKind, string> = {
  missing_clock_off: "No clock-off",
  overlap: "Overlapping clocks",
  long_shift: "Over 12 hours in a day",
  paid_no_clock: "Paid, nothing clocked",
  clock_no_paid: "Clocked, nothing paid",
  payslip_mismatch: "Timesheet and payslip differ",
};

export interface Problem {
  kind: ProblemKind;
  staffId: string;
  date: string;
  detail: string;
}

export const LONG_SHIFT_HOURS = 12;
const OVERLAP_MIN_MS = 60_000;

/** Missing clock-offs (open from before today), overlaps (job + non-job, any pair) and over-long single entries. */
export function clockProblems(entries: ClockEntry[], todayKey: string, nowIso: string): Problem[] {
  const out: Problem[] = [];
  const byStaff = new Map<string, ClockEntry[]>();
  for (const e of entries) {
    const list = byStaff.get(e.staff_id) ?? [];
    list.push(e);
    byStaff.set(e.staff_id, list);
  }
  const label = (e: ClockEntry) => (e.kind === "job" ? "job time" : nonJobLabel(e.code ?? ""));
  for (const [staffId, list] of byStaff) {
    const sorted = [...list].sort((a, b) => Date.parse(a.clock_in) - Date.parse(b.clock_in));
    for (const e of sorted) {
      const day = dateKeyInBusinessTZ(e.clock_in);
      if (!e.clock_out && day < todayKey) {
        out.push({ kind: "missing_clock_off", staffId, date: day, detail: `${label(e)} clocked on and never off` });
      }
    }
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const aEnd = Date.parse(a.clock_out ?? nowIso);
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j];
        const bStart = Date.parse(b.clock_in);
        if (bStart >= aEnd) break;
        const overlap = Math.min(aEnd, Date.parse(b.clock_out ?? nowIso)) - bStart;
        if (overlap >= OVERLAP_MIN_MS) {
          out.push({
            kind: "overlap",
            staffId,
            date: dateKeyInBusinessTZ(b.clock_in),
            detail: `${label(a)} and ${label(b)} overlap by ${Math.round(overlap / 60_000)} min`,
          });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export interface StaffRef {
  id: string;
  full_name: string | null;
}

export interface EmployeeLink {
  xero_employee_id: string;
  staff_id: string | null;
  name: string;
}

export interface PayslipHoursRow extends DayHours {
  xero_employee_id: string;
  pay_run_id: string;
}

export interface PayRunRow {
  id: string;
  period_start: string;
  period_end: string;
  status: string;
}

export interface PersonDay {
  date: string;
  paid: number;
  work: number;
  leave: number;
  holiday: number;
  job: number;
  nonJob: number;
  problems: ProblemKind[];
}

export interface HoursGapPerson {
  staffId: string;
  name: string;
  xeroEmployeeId: string;
  paid: number;
  /** Worked paid hours: paid − leave − public holidays. */
  work: number;
  leave: number;
  holiday: number;
  job: number;
  nonJob: number;
  nonJobByCode: Record<string, number>;
  gap: number;
  gapPct: number | null;
  flagged: boolean;
  /** DIRECTOR ONLY — null for everyone else, and when no rate is known. */
  gapDollars: number | null;
  /** approved = every timesheet day approved/processed; draft = some aren't; none = no timesheet. */
  timesheet: "approved" | "draft" | "none";
  days: PersonDay[];
}

export interface HoursGapTotals {
  paid: number;
  work: number;
  leave: number;
  holiday: number;
  job: number;
  nonJob: number;
  gap: number;
  gapPct: number | null;
  gapDollars: number | null;
}

export interface HoursGapReport {
  period: PayPeriod;
  people: HoursGapPerson[];
  totals: HoursGapTotals;
  problems: Problem[];
  /** App staff with time clocked in the period and no Xero employee paired. */
  unmatchedStaff: StaffRef[];
}

export interface HoursGapInput {
  period: PayPeriod;
  todayKey: string;
  nowIso: string;
  flagPct: number;
  links: EmployeeLink[];
  staff: StaffRef[];
  timesheetDays: TimesheetDayRow[];
  payRuns: PayRunRow[];
  payslips: PayslipHoursRow[];
  entries: ClockEntry[];
  /** Director only: staff id → hourly rate, and the on-cost %. Absent → no dollars. */
  costs?: { rates: Map<string, number>; onCostPct: number } | null;
}

const PAYSLIP_TOLERANCE = 0.1;

export function buildHoursGap(input: HoursGapInput): HoursGapReport {
  const { period, todayKey, nowIso, flagPct } = input;
  const dates = periodDates(period);
  const inPeriod = (d: string) => d >= period.start && d <= period.end;
  const names = new Map(input.staff.map((s) => [s.id, s.full_name ?? "Unnamed"]));

  const linked = input.links.filter((l): l is EmployeeLink & { staff_id: string } => !!l.staff_id);
  const staffIds = new Set(linked.map((l) => l.staff_id));

  // Clocked hours per person per day.
  const job = new Map<string, Map<string, number>>();
  const nonJob = new Map<string, Map<string, number>>();
  const nonJobCodes = new Map<string, Record<string, number>>();
  const add = (m: Map<string, Map<string, number>>, s: string, d: string, h: number) => {
    const inner = m.get(s) ?? new Map<string, number>();
    inner.set(d, round2((inner.get(d) ?? 0) + h));
    m.set(s, inner);
  };
  const clockedStaff = new Set<string>();
  for (const e of input.entries) {
    for (const { date, hours } of splitByDay(e, nowIso)) {
      if (!inPeriod(date)) continue;
      clockedStaff.add(e.staff_id);
      if (e.kind === "job") add(job, e.staff_id, date, hours);
      else {
        add(nonJob, e.staff_id, date, hours);
        const codes = nonJobCodes.get(e.staff_id) ?? {};
        const code = e.code ?? "other";
        codes[code] = round2((codes[code] ?? 0) + hours);
        nonJobCodes.set(e.staff_id, codes);
      }
    }
  }

  const periodEntries = input.entries.filter((e) => {
    const d = dateKeyInBusinessTZ(e.clock_in);
    return inPeriod(d) || (!e.clock_out && d < period.start && splitByDay(e, nowIso).some((s) => inPeriod(s.date)));
  });
  const problems: Problem[] = clockProblems(periodEntries, todayKey, nowIso).filter((p) => staffIds.has(p.staffId));

  const people: HoursGapPerson[] = [];
  for (const link of linked) {
    const staffId = link.staff_id;
    const sheetDays = input.timesheetDays.filter(
      (t) => t.xero_employee_id === link.xero_employee_id && inPeriod(t.work_date) && (APPROVED_STATUSES.has(t.status) || t.timesheet_id.startsWith("leave:"))
    );
    const allSheet = input.timesheetDays.filter((t) => t.xero_employee_id === link.xero_employee_id && inPeriod(t.work_date) && !t.timesheet_id.startsWith("leave:"));
    const timesheet: HoursGapPerson["timesheet"] = !allSheet.length
      ? "none"
      : allSheet.every((t) => APPROVED_STATUSES.has(t.status))
        ? "approved"
        : "draft";

    const paidByDay = new Map<string, DayHours>();
    for (const t of sheetDays) {
      const h = paidByDay.get(t.work_date) ?? emptyHours();
      h.work = round2(h.work + Number(t.work));
      h.leave = round2(h.leave + Number(t.leave));
      h.holiday = round2(h.holiday + Number(t.holiday));
      paidByDay.set(t.work_date, h);
    }
    const jobDays = job.get(staffId) ?? new Map();
    const nonJobDays = nonJob.get(staffId) ?? new Map();

    const days: PersonDay[] = dates.map((date) => {
      const h = paidByDay.get(date) ?? emptyHours();
      return {
        date,
        paid: paidOf(h),
        work: h.work,
        leave: h.leave,
        holiday: h.holiday,
        job: jobDays.get(date) ?? 0,
        nonJob: nonJobDays.get(date) ?? 0,
        problems: [],
      };
    });

    for (const d of days) {
      const clocked = round2(d.job + d.nonJob);
      if (clocked > LONG_SHIFT_HOURS) {
        problems.push({ kind: "long_shift", staffId, date: d.date, detail: `${clocked} h clocked in one day` });
      }
      if (d.work > 0 && clocked === 0 && d.date < todayKey) {
        problems.push({ kind: "paid_no_clock", staffId, date: d.date, detail: `${d.work} h paid, nothing clocked` });
      }
      if (clocked > 0 && d.paid === 0 && timesheet !== "none") {
        problems.push({ kind: "clock_no_paid", staffId, date: d.date, detail: `${clocked} h clocked, nothing paid` });
      }
    }

    // Timesheet against payslip, once the pay run is posted.
    const run = input.payRuns.find((r) => r.status === "POSTED" && r.period_start === period.start && r.period_end === period.end);
    if (run) {
      const slips = input.payslips.filter((p) => p.pay_run_id === run.id && p.xero_employee_id === link.xero_employee_id);
      if (slips.length) {
        const slipPaid = round2(slips.reduce((s, p) => s + paidOf(p), 0));
        const sheetPaid = round2(days.reduce((s, d) => s + d.paid, 0));
        if (Math.abs(slipPaid - sheetPaid) > PAYSLIP_TOLERANCE) {
          problems.push({
            kind: "payslip_mismatch",
            staffId,
            date: period.end,
            detail: `Timesheets ${sheetPaid} h, payslip ${slipPaid} h`,
          });
        }
      }
    }

    const sum = (pick: (d: PersonDay) => number) => round2(days.reduce((s, d) => s + pick(d), 0));
    const work = sum((d) => d.work);
    const jobHours = sum((d) => d.job);
    const figures = gapFigures(work, jobHours, flagPct);
    const rate = input.costs?.rates.get(staffId);
    people.push({
      staffId,
      name: names.get(staffId) ?? link.name,
      xeroEmployeeId: link.xero_employee_id,
      paid: sum((d) => d.paid),
      work,
      leave: sum((d) => d.leave),
      holiday: sum((d) => d.holiday),
      job: jobHours,
      nonJob: sum((d) => d.nonJob),
      nonJobByCode: nonJobCodes.get(staffId) ?? {},
      ...figures,
      gapDollars: input.costs && rate !== undefined ? gapDollars(figures.gap, rate, input.costs.onCostPct) : null,
      timesheet,
      days,
    });
  }

  // Problems back onto their days.
  for (const p of problems) {
    const day = people.find((x) => x.staffId === p.staffId)?.days.find((d) => d.date === p.date);
    if (day && !day.problems.includes(p.kind)) day.problems.push(p.kind);
  }

  const withDollars = !!input.costs;
  people.sort((a, b) =>
    withDollars ? Math.abs(b.gapDollars ?? 0) - Math.abs(a.gapDollars ?? 0) || Math.abs(b.gap) - Math.abs(a.gap) : Math.abs(b.gap) - Math.abs(a.gap)
  );

  const tot = (pick: (p: HoursGapPerson) => number) => round2(people.reduce((s, p) => s + pick(p), 0));
  const work = tot((p) => p.work);
  const jobHours = tot((p) => p.job);
  const gap = round2(work - jobHours);
  const totals: HoursGapTotals = {
    paid: tot((p) => p.paid),
    work,
    leave: tot((p) => p.leave),
    holiday: tot((p) => p.holiday),
    job: jobHours,
    nonJob: tot((p) => p.nonJob),
    gap,
    gapPct: work > 0 ? Math.round((gap / work) * 1000) / 10 : null,
    gapDollars: withDollars ? tot((p) => p.gapDollars ?? 0) : null,
  };

  const unmatchedStaff = [...clockedStaff]
    .filter((id) => !staffIds.has(id))
    .map((id) => ({ id, full_name: names.get(id) ?? null }))
    .sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? ""));

  problems.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  return { period, people, totals, problems, unmatchedStaff };
}

/**
 * Ready for the director's email: the period has ended and every paired person
 * who has had timesheets lately has this period's timesheets all approved /
 * processed (salaried staff with no timesheets don't hold it up). At least one
 * approved timesheet must exist.
 */
export function periodReadyToEmail(report: HoursGapReport, recentlyOnTimesheets: Set<string>, todayKey: string): boolean {
  if (report.period.end >= todayKey) return false;
  const expected = report.people.filter((p) => recentlyOnTimesheets.has(p.xeroEmployeeId));
  if (!expected.length) return false;
  return expected.every((p) => p.timesheet === "approved");
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function csvCell(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (/^[=+\-@]/.test(s) && typeof v === "string") s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One row per person per day. Dollars only when the report carries them (the director). */
export function hoursGapCsv(report: HoursGapReport): string {
  const dollars = report.totals.gapDollars !== null;
  const head = ["Person", "Date", "Paid h", "Worked paid h", "Leave h", "Public holiday h", "Job h", "Non-job h", "Problems"];
  if (dollars) head.push("Gap $");
  const rows: (string | number | null)[][] = [head];
  for (const p of report.people) {
    for (const d of p.days) {
      rows.push([p.name, d.date, d.paid, d.work, d.leave, d.holiday, d.job, d.nonJob, d.problems.map((k) => PROBLEM_LABELS[k]).join("; ")]);
    }
    const total: (string | number | null)[] = [p.name, `${report.period.start} to ${report.period.end}`, p.paid, p.work, p.leave, p.holiday, p.job, p.nonJob, `Gap ${p.gap} h${p.gapPct === null ? "" : ` (${p.gapPct}%)`}`];
    if (dollars) total.push(p.gapDollars);
    rows.push(total);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
