// The "Clock on" button on the My Jobs home screen (second UX review, Dec
// 2026): one big button on today's next job, so a technician arriving on site
// doesn't have to open the job first. It opens the job with `?clockon=1` and
// the job's Today card runs its own Clock on step (same stage picker, same
// outbox write, works offline) — nothing here writes a time entry.

/** Job statuses that can't take a clock-on from the home screen. */
const CLOSED = new Set(["completed", "cancelled", "on_hold"]);

/**
 * The key of the today card that gets the button: the first of today's
 * entries (already in time order) on a job that isn't closed. None while the
 * technician is clocked on anywhere — the clocked-on banner owns that state.
 */
export function homeClockOnKey(
  todayEntries: readonly { key: string; job: { status: string } }[],
  openClockCount: number
): string | null {
  if (openClockCount > 0) return null;
  return todayEntries.find((e) => !CLOSED.has(e.job.status))?.key ?? null;
}

/** `?clockon=1` on a job link: true only for that exact value. */
export function wantsAutoClockOn(param: string | string[] | undefined): boolean {
  return (Array.isArray(param) ? param[0] : param) === "1";
}
