// "Sick today" in one click from the schedule board (29 Nov 2026). Pure — no
// I/O, no React. The board (components/schedule/team-schedule-view.tsx) and
// the route (app/api/schedule/sick-day/route.ts) share these rules.
//
// Justin: "we need a more simplistic way to mark someone is sick for the day
// if someone calls in sick. it's usually for the whole day". Leave is still
// ONE staff_leave row (0014) — the same record an admin types in Staff →
// Cost & Leave → Leave Log — so the leave tile, "Needs reassigning" and the
// "Book anyway?" checks all follow from the existing 0112 code. The row is:
//   leave_type 'sick', start_date = end_date = that day, hours SICK_DAY_HOURS
//   (a standard 7.6 h day — at or over FULL_DAY_MIN_HOURS, so a full day),
//   no start/end time, notes SICK_DAY_NOTE, created_by the office user.
//
// Office AND admin may mark it (office takes the sick calls). staff_leave
// stays admin-only by RLS; the route writes with the service role after
// requireOfficeOrAdmin. Undo ("Remove (not sick)") deletes only a one-day
// sick row that wasn't imported from Xero — anything else is the admin's job
// in the Leave Log.
import { shiftDateKey } from "./date";
import { leaveDays, type ScheduleLeave } from "./staff-leave";

/** A standard day — over FULL_DAY_MIN_HOURS (6), so the schedule reads it as a whole day. */
export const SICK_DAY_HOURS = 7.6;
export const SICK_DAY_NOTE = "Marked sick from the schedule";

/** The board offers "Sick" from this many days back (sick calls are sometimes logged late), and on every later day. */
export const SICK_DAY_OFFER_BACK_DAYS = 7;
/** What the route accepts: this many days back … */
export const SICK_DAY_MAX_BACK_DAYS = 60;
/** … to this many ahead. */
export const SICK_DAY_MAX_AHEAD_DAYS = 400;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date "YYYY-MM-DD" (rejects 2026-02-30). */
export function isRealDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Null when the route may write sick leave on `dateKey` (today = `todayKey`, Melbourne); otherwise the sentence. */
export function sickDateProblem(dateKey: unknown, todayKey: string): string | null {
  if (!isRealDateKey(dateKey)) return "Pick a day.";
  if (dateKey < shiftDateKey(todayKey, -SICK_DAY_MAX_BACK_DAYS)) return `Sick days more than ${SICK_DAY_MAX_BACK_DAYS} days ago are entered in Staff → Cost & Leave.`;
  if (dateKey > shiftDateKey(todayKey, SICK_DAY_MAX_AHEAD_DAYS)) return "That day is too far ahead.";
  return null;
}

/** Whether the board shows "Sick" on this day: a week back, today and on. */
export function canOfferSickOn(dateKey: string, todayKey: string): boolean {
  return dateKey >= shiftDateKey(todayKey, -SICK_DAY_OFFER_BACK_DAYS);
}

/** A staff_leave row as the route reads it (no notes, nothing else). */
export type LeaveRow = Pick<ScheduleLeave, "id" | "staff_id" | "start_date" | "end_date" | "hours" | "start_time" | "end_time" | "leave_type"> & {
  xero_leave_application_id?: string | null;
};

function coversAsFullDay(row: LeaveRow, dateKey: string): boolean {
  return leaveDays({ ...row, id: row.id ?? null }).some((d) => d.dateKey === dateKey && d.fullDay);
}

/** Sick leave the person already has covering `dateKey` as a whole day — what makes a second POST a no-op. */
export function existingSickLeave(rows: readonly LeaveRow[], staffId: string, dateKey: string): LeaveRow | null {
  return rows.find((r) => r.staff_id === staffId && r.leave_type === "sick" && coversAsFullDay(r, dateKey)) ?? null;
}

/** Other leave (annual, a public holiday, …) already covering `dateKey` as a whole day. */
export function otherFullDayLeave(rows: readonly LeaveRow[], staffId: string, dateKey: string): LeaveRow | null {
  return rows.find((r) => r.staff_id === staffId && r.leave_type !== "sick" && coversAsFullDay(r, dateKey)) ?? null;
}

/** The one row a POST writes. */
export function sickDayRow(staffId: string, dateKey: string, createdBy: string) {
  return {
    staff_id: staffId,
    leave_type: "sick" as const,
    start_date: dateKey,
    end_date: dateKey,
    hours: SICK_DAY_HOURS,
    notes: SICK_DAY_NOTE,
    created_by: createdBy,
  };
}

/**
 * Whether "Remove (not sick)" may delete this row: sick, one day, no part-day
 * times, not imported from Xero. Multi-day, other types and Xero imports stay
 * the admin's job in the Leave Log.
 */
export function isRemovableSickDay(row: LeaveRow): boolean {
  return (
    row.leave_type === "sick" &&
    row.start_date === row.end_date &&
    !row.start_time &&
    !row.end_time &&
    !row.xero_leave_application_id
  );
}

/**
 * What the board can tell before asking the server: a one-day leave whose
 * type is sick — or withheld from this viewer (null; the server checks).
 */
export function mayOfferRemove(leave: Pick<ScheduleLeave, "start_date" | "end_date" | "leave_type" | "start_time">): boolean {
  return leave.start_date === leave.end_date && !leave.start_time && (leave.leave_type === "sick" || leave.leave_type === null);
}

/** One booking listed in the "mark sick" confirm. */
export type SickDayBooking = { bookingId: string; jobNumber: number; title: string; startIso: string };

/**
 * That person's bookings on that day, earliest first — the confirm lists them
 * ("These bookings will be flagged Needs reassigning"). Closed jobs (completed,
 * cancelled) are history and left out.
 */
export function sickDayBookings(
  bookings: readonly { id: string; job_id: string; staff_id: string | null }[],
  staffId: string,
  dateKey: string,
  daysOf: (bookingId: string) => readonly { dateKey: string; startIso: string }[],
  jobOf: (jobId: string) => { job_number: number; title: string; status: string } | undefined,
): SickDayBooking[] {
  const out: SickDayBooking[] = [];
  for (const b of bookings) {
    if (b.staff_id !== staffId) continue;
    const job = jobOf(b.job_id);
    if (!job || job.status === "completed" || job.status === "cancelled") continue;
    const day = daysOf(b.id).find((d) => d.dateKey === dateKey);
    if (day) out.push({ bookingId: b.id, jobNumber: job.job_number, title: job.title, startIso: day.startIso });
  }
  return out.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
}
