// The Plans folder of the other jobs at a job's site (Dec 2026) — read for
// app/api/jobs/[id]/site-plans as the CALLER (RLS decides; office-only rows are
// also left out explicitly). Tested in tests/unit/job-document-upload.test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface SitePlan {
  id: string;
  job_id: string;
  job_number: number | null;
  job_title: string | null;
  file_name: string;
  file_size: number | null;
  file_type: string | null;
  created_at: string;
  storage_path: string;
}

const MAX_JOBS = 500;
const MAX_PLANS = 100;
const CHUNK = 100;

/** Folder column missing (before 0114) — no site plans, not an error. */
function isNotSwitchedOn(error: { code?: string } | null | undefined): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204");
}

export async function loadSitePlans(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  jobId: string
): Promise<{ ok: true; plans: SitePlan[] } | { ok: false; error: unknown }> {
  const { data: job, error: jobError } = await supabase.from("jobs").select("id, site_id").eq("id", jobId).maybeSingle();
  if (jobError) return { ok: false, error: jobError };
  const siteId = (job as { site_id?: string | null } | null)?.site_id;
  if (!siteId) return { ok: true, plans: [] };

  const { data: jobs, error: jobsError } = await supabase
    .from("jobs")
    .select("id, job_number, title")
    .eq("site_id", siteId)
    .neq("id", jobId)
    .order("created_at", { ascending: false })
    .limit(MAX_JOBS);
  if (jobsError) return { ok: false, error: jobsError };
  const siteJobs = (jobs ?? []) as { id: string; job_number: number | null; title: string | null }[];
  if (siteJobs.length === 0) return { ok: true, plans: [] };
  const byId = new Map(siteJobs.map((j) => [j.id, j]));

  const rows: Omit<SitePlan, "job_number" | "job_title">[] = [];
  const ids = siteJobs.map((j) => j.id);
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("job_documents")
      .select("id, job_id, file_name, file_size, file_type, created_at, storage_path")
      .in("job_id", ids.slice(i, i + CHUNK))
      .eq("folder", "plans")
      .eq("office_only", false)
      .order("created_at", { ascending: false })
      .limit(MAX_PLANS);
    if (isNotSwitchedOn(error)) return { ok: true, plans: [] };
    if (error) return { ok: false, error };
    rows.push(...((data ?? []) as Omit<SitePlan, "job_number" | "job_title">[]));
  }
  const plans = rows
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .slice(0, MAX_PLANS)
    .map((r) => ({ ...r, job_number: byId.get(r.job_id)?.job_number ?? null, job_title: byId.get(r.job_id)?.title ?? null }));
  return { ok: true, plans };
}
