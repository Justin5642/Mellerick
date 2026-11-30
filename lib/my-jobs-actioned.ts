// My Jobs drops a job once you've actioned it (Justin, 30 Nov 2026): "It
// needs to come off my jobs as soon as someone has either marked it complete
// or finished for the day. If they are there the next day, it'll be scheduled
// to them, so as soon as they've actioned it, needs to leave their my jobs and
// not be reoccurring no matter what."
//
// An ACTION is one of the user's own job_notes rows with source "day_finish"
// ("Finish for today") or "stage_complete" (a stage-only sign-off while other
// stages stay open), or — on the phone — the same action still queued in the
// outbox (mobile/lib/myJobsActionedMarkers.ts). A job that closes outright
// leaves My Jobs by its status anyway.
//
// Pure, no I/O. The web reads in app/dashboard/my-jobs/page.tsx; the phone in
// mobile/lib/data/reads/myJobsActivity.ts and components/jobs/my-jobs-screen.tsx.
//
// MIRRORED byte for byte below the imports at mobile/lib/myJobsActioned.ts
// (tests/unit/my-jobs-actioned-mirror.test.ts) — change this file first, then
// copy its body.
//
// No money anywhere: ids, timestamps and days only.
import { dateKeyInBusinessTZ } from "./date";
import { scheduleDays } from "./scheduling";

/** The job_notes sources that take a job off My Jobs. */
export const MY_JOBS_ACTION_SOURCES = ["day_finish", "stage_complete"] as const;

/** A booking, as much of it as the rule reads (0071/0079 window columns). */
export interface ActionedBooking {
  job_id: string;
  staff_id: string | null;
  starts_at: string;
  ends_at: string | null;
  daily: boolean;
}

/** One of the user's actions on a job: when it happened. */
export interface JobAction {
  job_id: string;
  at: string;
}

/** One of the user's WORK clock-ons on a job. */
export interface JobClockOn {
  job_id: string;
  clock_in: string;
}

/**
 * A timestamp as JS parses it everywhere: Postgres' "2026-11-30 05:00:00+00"
 * (what a mirror can hold) → "2026-11-30T05:00:00+00:00".
 */
export function normaliseTimestamp(iso: string): string {
  return iso.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
}

function instant(iso: string): number {
  const t = Date.parse(normaliseTimestamp(iso));
  return Number.isFinite(t) ? t : Number.NaN;
}

/** The latest of the ISO timestamps (by instant), or null. */
export function latestInstant(isos: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestT = Number.NEGATIVE_INFINITY;
  for (const iso of isos) {
    if (!iso) continue;
    const t = instant(iso);
    if (!Number.isFinite(t)) continue;
    if (t > bestT) {
      best = iso;
      bestT = t;
    }
  }
  return best;
}

/**
 * Whether one job is hidden from this user's My Jobs. Hidden when they have
 * actioned it, and since their latest action:
 *   • none of THEIR bookings on it has a booked Melbourne day AFTER the
 *     action's day (0071/0079 day rules — never starts_at alone), and
 *   • they haven't clocked on to it again.
 * Nothing else brings it back — not another booking later the same day, not
 * the office editing the job, not someone else's action.
 */
export function isActionedOffMyJobs(input: {
  /** The user's own action times on this job (notes + queued). */
  actions: readonly string[];
  /** The user's own bookings on this job. */
  bookings: readonly Pick<ActionedBooking, "starts_at" | "ends_at" | "daily">[];
  /** The user's own WORK clock-on times on this job. */
  clockOns: readonly string[];
}): boolean {
  const action = latestInstant(input.actions);
  if (!action) return false;
  const actionDay = dateKeyInBusinessTZ(normaliseTimestamp(action));
  const actionT = instant(action);
  for (const b of input.bookings) {
    const days = scheduleDays({ scheduled_start: b.starts_at, scheduled_end: b.ends_at, schedule_daily: b.daily });
    if (days.some((d) => d.dateKey > actionDay)) return false;
  }
  for (const c of input.clockOns) {
    const t = instant(c);
    if (Number.isFinite(t) && t > actionT) return false;
  }
  return true;
}

/**
 * The jobs still on this user's My Jobs: every job except those
 * isActionedOffMyJobs hides. Only the user's own actions, bookings and
 * clock-ons count; the rest are ignored, so callers may pass whatever they
 * read for the jobs.
 */
export function jobsStillOnMyJobs<J extends { id: string }>(
  jobs: readonly J[],
  userId: string,
  data: {
    /** Actions already known to be the user's (their own notes, queued markers). */
    actions: readonly JobAction[];
    bookings: readonly ActionedBooking[] | null;
    /** The user's WORK clock-ons. */
    clockOns: readonly JobClockOn[];
  },
): J[] {
  const by = <T extends { job_id: string }>(rows: readonly T[]) => {
    const map = new Map<string, T[]>();
    for (const r of rows) {
      const list = map.get(r.job_id);
      if (list) list.push(r);
      else map.set(r.job_id, [r]);
    }
    return map;
  };
  const actions = by(data.actions);
  const bookings = by((data.bookings ?? []).filter((b) => b.staff_id === userId));
  const clockOns = by(data.clockOns);
  return jobs.filter(
    (job) =>
      !isActionedOffMyJobs({
        actions: (actions.get(job.id) ?? []).map((a) => a.at),
        bookings: bookings.get(job.id) ?? [],
        clockOns: (clockOns.get(job.id) ?? []).map((c) => c.clock_in),
      }),
  );
}
