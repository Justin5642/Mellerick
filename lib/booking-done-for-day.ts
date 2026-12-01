// "Done for the day" on the schedule (Justin, 1 Dec 2026): "jobs completed
// for that day should say completed for the day once hours have been put in.
// E.g. Iggy 24 Nov, 327 Sessions Road still showing open but he clicked
// Finished for the day."
//
// A booking's day is DONE FOR THE DAY when its technician actioned the job
// that Melbourne day — one of THEIR OWN job_notes with source "day_finish"
// ("Finish for today") or "stage_complete" (a stage-only sign-off), the same
// signal My Jobs uses (lib/my-jobs-actioned.ts) — and that day is one of the
// booking's booked days (0071/0079 day rules — never starts_at alone). A
// whole-job sign-off already shows "Completed". A booking done on any of its
// days is never "Not attended".
//
// Pure, no I/O. The web reads in lib/booking-done-for-day-data.ts (the
// schedule page, office/admin only); the phone in
// mobile/lib/data/reads/attendance.ts (the office Schedule tab, online).
//
// MIRRORED byte for byte below the imports at mobile/lib/bookingDoneForDay.ts
// (tests/unit/booking-done-for-day-mirror.test.ts) — change this file first,
// then copy its body.
//
// No money anywhere: ids, sources, timestamps and days only — never the
// note's text.
import { BUSINESS_TIME_ZONE, dateKeyInBusinessTZ } from "./date";
import { scheduleDays } from "./scheduling";

export const DONE_FOR_DAY = "Done for the day";

/** The job_notes sources that mark a technician's day on a job as done. */
export const DONE_FOR_DAY_SOURCES = ["day_finish", "stage_complete"] as const;

/** The job_notes columns the read selects — never `content`. */
export const DONE_NOTE_COLUMNS = "id, job_id, author_id, source, created_at";

/** A job_notes row, as much of it as the rule reads. */
export interface DoneNote {
  job_id: string | null;
  author_id: string | null;
  source: string | null;
  created_at: string | null;
}

/** A booking, as much of it as the rule reads. */
export interface DoneBooking {
  id: string;
  job_id: string;
  staff_id: string | null;
  starts_at: string;
  ends_at: string | null;
  daily: boolean;
}

/** One done day of a booking: the day, what was done and when (the latest that day). */
export interface DoneDay {
  dateKey: string;
  source: string;
  at: string;
}

function normalise(iso: string): string {
  return iso.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
}

function instant(iso: string): number {
  const t = Date.parse(normalise(iso));
  return Number.isFinite(t) ? t : Number.NaN;
}

export function isDoneSource(source: string | null | undefined): boolean {
  return !!source && (DONE_FOR_DAY_SOURCES as readonly string[]).includes(source);
}

/**
 * Each booking's done days (booking id → days, in day order). Only the
 * booking's OWN technician's notes on its job count; Unassigned bookings are
 * never done. Bookings with none are left out.
 */
export function doneDaysByBooking(bookings: readonly DoneBooking[], notes: readonly DoneNote[]): Record<string, DoneDay[]> {
  // "staff|job|day" → the latest action that day.
  const actions = new Map<string, { source: string; at: string; t: number }>();
  for (const n of notes) {
    if (!n.job_id || !n.author_id || !n.created_at || !isDoneSource(n.source)) continue;
    const t = instant(n.created_at);
    if (!Number.isFinite(t)) continue;
    const key = `${n.author_id}|${n.job_id}|${dateKeyInBusinessTZ(new Date(t))}`;
    const prev = actions.get(key);
    if (!prev || t > prev.t) actions.set(key, { source: n.source as string, at: n.created_at, t });
  }
  const out: Record<string, DoneDay[]> = {};
  if (actions.size === 0) return out;
  for (const b of bookings) {
    if (!b.staff_id) continue;
    const days = scheduleDays({ scheduled_start: b.starts_at, scheduled_end: b.ends_at, schedule_daily: b.daily });
    const done: DoneDay[] = [];
    for (const d of days) {
      const a = actions.get(`${b.staff_id}|${b.job_id}|${d.dateKey}`);
      if (a) done.push({ dateKey: d.dateKey, source: a.source, at: a.at });
    }
    if (done.length > 0) out[b.id] = done;
  }
  return out;
}

/** The done days' keys per booking — what the board carries on each booking (`done_days`). */
export function doneDayKeys(done: Record<string, DoneDay[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, days] of Object.entries(done)) out[id] = days.map((d) => d.dateKey);
  return out;
}

/** Whether this booking's placement on `dateKey` is done for the day. */
export function isDoneOn(b: { done_days?: readonly string[] | null }, dateKey: string): boolean {
  return !!b.done_days && b.done_days.includes(dateKey);
}

/** Whether the booking is done on any of its days (then it is never "Not attended"). */
export function isDoneAnyDay(b: { done_days?: readonly string[] | null }): boolean {
  return !!b.done_days && b.done_days.length > 0;
}

/** Drops "Not attended" items whose booking was done for the day. */
export function withoutDoneBookings<T extends { bookingId: string }>(items: readonly T[], done: Record<string, unknown>): T[] {
  return items.filter((i) => !(i.bookingId in done));
}

/**
 * The jobs worth reading notes for: someone's booking with a booked day from
 * `fromKey` up to `todayKey` (a note is never in the future).
 */
export function doneCandidateJobIds(bookings: readonly DoneBooking[], window: { todayKey: string; fromKey: string }): string[] {
  const ids = new Set<string>();
  for (const b of bookings) {
    if (!b.staff_id || ids.has(b.job_id)) continue;
    const days = scheduleDays({ scheduled_start: b.starts_at, scheduled_end: b.ends_at, schedule_daily: b.daily });
    if (days.some((d) => d.dateKey >= window.fromKey && d.dateKey <= window.todayKey)) ids.add(b.job_id);
  }
  return Array.from(ids).sort();
}

/** "3:12 pm", Melbourne wall clock. */
function timeLabel(iso: string): string {
  return new Date(normalise(iso))
    .toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: BUSINESS_TIME_ZONE })
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** "Finished for the day at 3:12 pm" / "Stage signed off at 3:12 pm". */
export function doneDetailText(d: Pick<DoneDay, "source" | "at">): string {
  const what = d.source === "stage_complete" ? "Stage signed off" : "Finished for the day";
  return `${what} at ${timeLabel(d.at)}`;
}
