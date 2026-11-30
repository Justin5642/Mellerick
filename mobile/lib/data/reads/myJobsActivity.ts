import { supabase } from "../../supabase";
import { fromLocalOr } from "./source";
import { unwrapRows } from "./unwrap";
import { chunkIds, mergeResults } from "./pagedRows";
import { latestInstant, MY_JOBS_ACTION_SOURCES, type JobAction, type JobClockOn } from "../../myJobsActioned";

// What My Jobs needs to drop a job the user has actioned (lib/myJobsActioned.ts,
// Justin 30 Nov 2026): their own "Finish for today" / stage sign-off notes and
// their own WORK clock-ons, for the jobs on the list. Ids and timestamps only —
// never hours or a rate.
//
// No role gate: tech_job_notes / tech_time_entries carry the technician's
// rows on their jobs (author_id, source, created_at; staff_id, clock_in), an
// office mirror carries everyone's inside the window, which always holds open
// jobs; the author / staff filter narrows either identically.
//
// Both paths answer the SAME shape: per job, the LATEST action and (only for
// actioned jobs) the LATEST clock-on, sorted by job id.

export const SQL_MY_JOB_ACTIONS = `
  SELECT job_id, created_at FROM job_notes
  WHERE author_id = ? AND source IN ('day_finish', 'stage_complete')`;

export const SQL_MY_WORK_CLOCK_ONS = `
  SELECT job_id, clock_in FROM time_entries
  WHERE staff_id = ? AND entry_type = 'work'`;

export interface MyJobsActivity {
  actions: JobAction[];
  clockOns: JobClockOn[];
}

/** Latest timestamp per job, for the given jobs only, sorted by job id. */
function latestPerJob(rows: readonly { job_id: string | null; at: string | null }[], jobIds: ReadonlySet<string>): { job_id: string; at: string }[] {
  const by = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.job_id || !r.at || !jobIds.has(r.job_id)) continue;
    const list = by.get(r.job_id);
    if (list) list.push(r.at);
    else by.set(r.job_id, [r.at]);
  }
  const out: { job_id: string; at: string }[] = [];
  for (const [job_id, ats] of by) {
    const at = latestInstant(ats);
    if (at) out.push({ job_id, at });
  }
  return out.sort((a, b) => (a.job_id < b.job_id ? -1 : a.job_id > b.job_id ? 1 : 0));
}

/** Shared by both paths, so they cannot disagree. */
export function shapeActivity(
  notes: readonly { job_id: string | null; created_at: string | null }[],
  entries: readonly { job_id: string | null; clock_in: string | null }[],
  jobIds: readonly string[],
): MyJobsActivity {
  const actions = latestPerJob(notes.map((n) => ({ job_id: n.job_id, at: n.created_at })), new Set(jobIds));
  const actioned = new Set(actions.map((a) => a.job_id));
  const clockOns = latestPerJob(entries.map((e) => ({ job_id: e.job_id, at: e.clock_in })), actioned).map((c) => ({
    job_id: c.job_id,
    clock_in: c.at,
  }));
  return { actions, clockOns };
}

export async function listMyJobsActivity(userId: string, jobIds: readonly string[]): Promise<MyJobsActivity> {
  return fromLocalOr<MyJobsActivity>(
    async (db) => {
      const notes = await db.getAll<{ job_id: string | null; created_at: string | null }>(SQL_MY_JOB_ACTIONS, [userId]);
      const entries = await db.getAll<{ job_id: string | null; clock_in: string | null }>(SQL_MY_WORK_CLOCK_ONS, [userId]);
      return shapeActivity(notes, entries, jobIds);
    },
    async () => {
      if (jobIds.length === 0) return { actions: [], clockOns: [] };
      const notes = unwrapRows(
        mergeResults(
          await Promise.all(
            chunkIds(jobIds).map(
              (ids) =>
                supabase
                  .from("job_notes")
                  .select("job_id, created_at")
                  .eq("author_id", userId)
                  .in("source", [...MY_JOBS_ACTION_SOURCES])
                  .in("job_id", ids)
                  // Newest first: under PostgREST's 1000-row cap the latest is kept.
                  .order("created_at", { ascending: false }) as never
            )
          )
        ),
        "listMyJobsActivity.notes"
      ) as unknown as { job_id: string | null; created_at: string | null }[];
      const actioned = [...new Set(notes.map((n) => n.job_id).filter((id): id is string => !!id))].sort();
      const entries = actioned.length
        ? (unwrapRows(
            mergeResults(
              await Promise.all(
                chunkIds(actioned).map(
                  (ids) =>
                    supabase
                      .from("time_entries")
                      .select("job_id, clock_in")
                      .eq("staff_id", userId)
                      .eq("entry_type", "work")
                      .in("job_id", ids)
                      .order("clock_in", { ascending: false }) as never
                )
              )
            ),
            "listMyJobsActivity.clockOns"
          ) as unknown as { job_id: string | null; clock_in: string | null }[])
        : [];
      return shapeActivity(notes, entries, jobIds);
    }
  );
}
