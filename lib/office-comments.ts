// Office comments on a job (0140, a draft until applied): "what are we waiting
// on" notes Emma and Justin leave under each job in Approvals (Justin's
// notebook, 8 Dec 2026: "a comment section … under each job, what we are
// waiting on, as to why the job can't be approved / invoiced yet — e.g.
// waiting on P/O"). Office/admin only by RLS; technicians read nothing.
// Reads and writes run as the CALLER. No money.

import type { SupabaseClient } from "@supabase/supabase-js";

export const OFFICE_COMMENT_MAX = 2000;

export interface OfficeComment {
  id: string;
  jobId: string;
  body: string;
  authorName: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string | null;
}

/** The trimmed body, or the sentence to show. */
export function checkCommentBody(raw: string): { ok: true; body: string } | { ok: false; error: string } {
  const body = raw.trim();
  if (!body) return { ok: false, error: "Write what you're waiting on." };
  if (body.length > OFFICE_COMMENT_MAX) return { ok: false, error: `Keep it under ${OFFICE_COMMENT_MAX} characters.` };
  return { ok: true, body };
}

/** The newest comment nobody has ticked off yet — the job's "Waiting on" line. */
export function waitingOn(comments: readonly OfficeComment[] | undefined): OfficeComment | null {
  let best: OfficeComment | null = null;
  for (const c of comments ?? []) {
    if (c.resolvedAt) continue;
    if (!best || Date.parse(c.createdAt) > Date.parse(best.createdAt)) best = c;
  }
  return best;
}

/** 0140 not applied yet. */
export function isMissingCommentsTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

type Row = {
  id: string;
  job_id: string;
  body: string;
  author_id: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
};

/**
 * Comments for these jobs, oldest first, keyed by job. `null` = comments aren't
 * switched on yet (no 0140) or the read failed — the screen hides the section.
 */
export async function loadOfficeComments(
  supabase: SupabaseClient,
  jobIds: readonly string[],
): Promise<Record<string, OfficeComment[]> | null> {
  const out: Record<string, OfficeComment[]> = {};
  const ids = [...new Set(jobIds)];
  if (ids.length === 0) return out;
  const rows: Row[] = [];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await supabase
        .from("job_office_comments")
        .select("id, job_id, body, author_id, created_at, resolved_at, resolved_by")
        .in("job_id", ids.slice(i, i + 100))
        .order("created_at", { ascending: true })
        .limit(1000);
      if (error) {
        if (!isMissingCommentsTable(error)) console.error("office comments read error:", error.code, error.message);
        return null;
      }
      rows.push(...((data ?? []) as Row[]));
    }
    const people = [...new Set(rows.flatMap((r) => [r.author_id, r.resolved_by]).filter((v): v is string => !!v))];
    const names = new Map<string, string | null>();
    if (people.length) {
      const { data } = await supabase.from("profiles").select("id, full_name").in("id", people);
      for (const p of (data ?? []) as { id: string; full_name: string | null }[]) names.set(p.id, p.full_name);
    }
    for (const r of rows) {
      (out[r.job_id] ??= []).push({
        id: r.id,
        jobId: r.job_id,
        body: r.body,
        authorName: r.author_id ? names.get(r.author_id) ?? null : null,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
        resolvedByName: r.resolved_by ? names.get(r.resolved_by) ?? null : null,
      });
    }
    return out;
  } catch (err) {
    console.error("office comments read failed:", err);
    return null;
  }
}

/** "Mon 8 Dec, 2:15 pm" in Melbourne. */
export function commentWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Australia/Melbourne",
  });
}
