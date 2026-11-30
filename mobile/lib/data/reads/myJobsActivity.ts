import { supabase } from "../../supabase";
import { fromLocalOr } from "./source";
import { unwrapRows } from "./unwrap";
import { chunkIds, mergeResults } from "./pagedRows";
import { latestInstant, MY_JOBS_ACTION_SOURCES, type JobAction } from "../../myJobsActioned";

// What My Jobs needs to drop a job the user has actioned (lib/myJobsActioned.ts,
// Justin 30 Nov 2026): their own "Finish for today" / stage sign-off notes for
// the jobs on the list. Ids and timestamps only. (Clock-ons are deliberately
// NOT read: only a later-day booking brings a job back — see the rule.)
//
// No role gate: tech_job_notes carries author_id, source and created_at for the
// technician's jobs; an office mirror carries everyone's inside the window,
// which always holds open jobs; the author filter narrows either identically.
//
// Both paths answer the SAME shape: per job, the LATEST action, sorted by job id.

export const SQL_MY_JOB_ACTIONS = `
  SELECT job_id, created_at FROM job_notes
  WHERE author_id = ? AND source IN ('day_finish', 'stage_complete')`;

export interface MyJobsActivity {
  actions: JobAction[];
}

/** Shared by both paths, so they cannot disagree. */
export function shapeActivity(
  notes: readonly { job_id: string | null; created_at: string | null }[],
  jobIds: readonly string[],
): MyJobsActivity {
  const wanted = new Set(jobIds);
  const by = new Map<string, string[]>();
  for (const n of notes) {
    if (!n.job_id || !n.created_at || !wanted.has(n.job_id)) continue;
    const list = by.get(n.job_id);
    if (list) list.push(n.created_at);
    else by.set(n.job_id, [n.created_at]);
  }
  const actions: JobAction[] = [];
  for (const [job_id, ats] of by) {
    const at = latestInstant(ats);
    if (at) actions.push({ job_id, at });
  }
  actions.sort((a, b) => (a.job_id < b.job_id ? -1 : a.job_id > b.job_id ? 1 : 0));
  return { actions };
}

export async function listMyJobsActivity(userId: string, jobIds: readonly string[]): Promise<MyJobsActivity> {
  return fromLocalOr<MyJobsActivity>(
    async (db) => {
      const notes = await db.getAll<{ job_id: string | null; created_at: string | null }>(SQL_MY_JOB_ACTIONS, [userId]);
      return shapeActivity(notes, jobIds);
    },
    async () => {
      if (jobIds.length === 0) return { actions: [] };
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
        "listMyJobsActivity"
      ) as unknown as { job_id: string | null; created_at: string | null }[];
      return shapeActivity(notes, jobIds);
    }
  );
}
