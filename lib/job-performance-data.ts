// Reads the rows behind "Job performance" (quoted against actual hours) and
// hands them to lib/job-performance.ts. Server-only, with the caller's client
// (admin pages). Covers jobs with work logged in the last 12 months.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { isMissingVariationColumn } from "@/lib/variation-time";
import { snapshotAt, type SnapshotRow } from "@/lib/overhead";
import { computeJobPerformance, type JobPerformance, type PerfJob, type PerfPo, type PerfQuoteLine, type PerfTime } from "@/lib/job-performance";

const DAY = 86_400_000;
const CHUNK = 100;

async function inChunks<T>(ids: string[], read: (chunk: string[]) => Promise<{ ok: true; rows: T[] } | { ok: false; error: string }>) {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const r = await read(ids.slice(i, i + CHUNK));
    if (!r.ok) throw new Error(r.error);
    out.push(...r.rows);
  }
  return out;
}

/** Average loaded cost per hour in a snapshot, weighted by productive hours. */
export function averageLoadedRate(snapshot: Pick<SnapshotRow, "detail"> | null): number | null {
  const people = (snapshot?.detail?.employees ?? []).filter((e) => e.loaded_cost_per_hour !== null && e.productive_hours > 0);
  const hrs = people.reduce((s, e) => s + e.productive_hours, 0);
  return hrs > 0 ? people.reduce((s, e) => s + (e.loaded_cost_per_hour ?? 0) * e.productive_hours, 0) / hrs : null;
}

/**
 * `currentRate` is today's average loaded cost — used for jobs worked before
 * the first snapshot, or when there are no snapshots yet.
 */
export async function loadJobPerformance(db: SupabaseClient, currentRate: number | null, now = new Date()): Promise<JobPerformance[]> {
  const since = new Date(now.getTime() - 365 * DAY).toISOString();
  const readTime = (columns: string) =>
    fetchAllRows<PerfTime>((c) =>
      db.from("time_entries").select(columns, c).eq("entry_type", "work").gte("clock_in", since).not("hours", "is", null).order("id") as never
    );
  let timeRes = await readTime("job_id, staff_id, hours, entry_type, variation_id, clock_in");
  if (!timeRes.ok && isMissingVariationColumn({ code: timeRes.code ?? "", message: timeRes.error })) {
    timeRes = await readTime("job_id, staff_id, hours, entry_type, clock_in");
  }
  if (!timeRes.ok) throw new Error(`time entries: ${timeRes.error}`);
  const time = timeRes.rows;
  const jobIds = [...new Set(time.map((t) => t.job_id))];
  if (jobIds.length === 0) return [];

  type JobRow = { id: string; job_number: number | null; title: string | null; status: string | null; estimated_hours: number | null; customers: { name: string } | null };
  type QuoteRow = { job_id: string; status: string; quote_items: { quantity: number | null; pricing_items: { pricing_type: string | null } | null }[] };
  type PoRow = { job_id: string; total_hours: number | null; po_cost_centers: { allocated_hours: number | null }[] };

  const [jobs, quotes, pos, snaps] = await Promise.all([
    inChunks<JobRow>(jobIds, (chunk) =>
      fetchAllRows<JobRow>((c) =>
        db.from("jobs").select("id, job_number, title, status, estimated_hours, customers(name)", c).in("id", chunk).neq("status", "cancelled").order("id") as never
      )
    ),
    inChunks<QuoteRow>(jobIds, (chunk) =>
      fetchAllRows<QuoteRow>((c) =>
        db.from("quotes").select("job_id, status, quote_items(quantity, pricing_items(pricing_type))", c).in("job_id", chunk).eq("status", "accepted").order("id") as never
      )
    ),
    inChunks<PoRow>(jobIds, (chunk) =>
      fetchAllRows<PoRow>((c) =>
        db.from("purchase_orders").select("job_id, total_hours, po_cost_centers(allocated_hours)", c).in("job_id", chunk).order("id") as never
      )
    ),
    fetchAllRows<SnapshotRow>((c) => db.from("cost_rate_snapshots").select("taken_at, overhead_total, productive_hours, overhead_rate, estimated, detail", c).order("taken_at") as never),
  ]);

  const perfJobs: PerfJob[] = jobs.map((j) => ({
    id: j.id,
    job_number: j.job_number,
    title: j.title,
    status: j.status,
    customer: j.customers?.name ?? null,
    estimated_hours: j.estimated_hours,
  }));
  const quoteLines: PerfQuoteLine[] = quotes.flatMap((q) =>
    (q.quote_items ?? []).map((i) => ({ job_id: q.job_id, status: q.status, quantity: i.quantity, pricing_type: i.pricing_items?.pricing_type ?? null }))
  );
  const perfPos: PerfPo[] = pos.map((p) => ({ job_id: p.job_id, total_hours: p.total_hours, allocated_hours: (p.po_cost_centers ?? []).map((c) => Number(c.allocated_hours) || 0) }));
  // Snapshots are a draft table (0142, not applied yet): without them, today's rate.
  const snapshots = snaps.ok ? snaps.rows : [];
  const rateAt = (date: string) => {
    const s = snapshotAt(snapshots, date);
    return (s && new Date(s.taken_at) <= new Date(date) ? averageLoadedRate(s) : null) ?? currentRate;
  };
  return computeJobPerformance(perfJobs, quoteLines, perfPos, time, rateAt);
}
