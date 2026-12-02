// Shared by the jobs list's server page (app/dashboard/jobs/page.tsx) and its
// client component (components/jobs/jobs-list-client.tsx).
//
// This MUST stay a plain module. These used to be exported from the "use client"
// component file, and a server component importing a value from a client
// module does not get the value — it gets a client reference. The server page
// then passed that reference to .select() as its column list, and the Jobs
// page showed nothing (18 Oct 2026). tests/unit/jobs-list-shared.test.ts pins it.

export const PAGE_SIZE = 50;
// Only what the list renders. The old select("*") pulled every column of
// every job (transcripts, notes, descriptions) for ~825+ jobs up front.
export const BASE_COLUMNS = "id, job_number, title, status, priority, scheduled_start, customers(name)";
// todo_listed_at drives the "To-do" badge. Until the to-do columns exist in the
// database PostgREST rejects the whole select with 42703 (undefined column), so
// the list retries once without it — the badge is optional, the list is not.
// scheduled_end + schedule_daily (0071) turn a multi-day job's date into its
// range; they ride the same retry, falling back to the start date alone.
export const LIST_COLUMNS = `${BASE_COLUMNS}, todo_listed_at, scheduled_end, schedule_daily`;

export type StageInfo = { stage: string; created_at: string };

/** job_id -> most recent stage note, from notes ordered newest first or not. */
export function latestStageByJob(
  notes: { job_id: string; stage: string; created_at: string | null }[],
  into = new Map<string, StageInfo>()
): Map<string, StageInfo> {
  for (const note of notes) {
    if (!note.created_at) continue;
    const existing = into.get(note.job_id);
    if (!existing || note.created_at > existing.created_at) into.set(note.job_id, { stage: note.stage, created_at: note.created_at });
  }
  return into;
}

// ---------------------------------------------------------------------------
// The Jobs list search filter (UX audit Phase 4, Dec 2026).
//
// It used to OR `status.ilike.%q%` and `priority.ilike.%q%` into every search.
// Those short columns have no index a contains-search can use, and one
// unindexable term in an OR makes the whole OR a full scan of jobs — twice per
// search (the page and its exact count): ~44 ms each on 20k jobs. Matching the
// word against the KNOWN statuses / priorities instead finds the same jobs and
// leaves title / description (trigram indexes, 0132, draft), job number, customer and
// site ids — all indexed — so the database answers in well under 1 ms.
// ---------------------------------------------------------------------------

export const JOB_STATUSES = ["pending", "scheduled", "in_progress", "on_hold", "completed", "cancelled"] as const;
export const JOB_PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/** Known values whose key or label ("in_progress" / "in progress") contains the word. */
export function matchingValues(values: readonly string[], q: string): string[] {
  const word = q.trim().toLowerCase();
  if (!word) return [];
  return values.filter((v) => v.includes(word) || v.replace(/_/g, " ").includes(word));
}

/**
 * The PostgREST `or=(…)` filter for a Jobs list search: title / description
 * contain the word, the job number is it, the customer or site matched it (ids
 * resolved first), or the status / priority is one whose name contains it.
 */
export function jobSearchFilter(q: string, customerIds: readonly string[], siteIds: readonly string[]): string {
  const ors = [`title.ilike.%${q}%`, `description.ilike.%${q}%`];
  const num = q.replace(/^#/, "");
  if (/^\d+$/.test(num)) ors.push(`job_number.eq.${num}`);
  const statuses = matchingValues(JOB_STATUSES, q);
  if (statuses.length) ors.push(`status.in.(${statuses.join(",")})`);
  const priorities = matchingValues(JOB_PRIORITIES, q);
  if (priorities.length) ors.push(`priority.in.(${priorities.join(",")})`);
  if (customerIds.length) ors.push(`customer_id.in.(${customerIds.join(",")})`);
  if (siteIds.length) ors.push(`site_id.in.(${siteIds.join(",")})`);
  return ors.join(",");
}

