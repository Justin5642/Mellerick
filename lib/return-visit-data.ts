// Reads for the office's list of return visit requests (0138, a draft until
// applied). Run as the CALLER (RLS: office/admin read every request), named
// columns only. A missing table or a failed read = an empty list — the
// schedule page never breaks over it. No money.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingReturnTable } from "./return-visit";

export interface OpenReturnRequest {
  id: string;
  jobId: string;
  jobNumber: number | null;
  jobTitle: string | null;
  address: string | null;
  reason: string;
  wantedOn: string | null;
  note: string | null;
  requestedBy: string | null;
  requesterName: string | null;
  createdAt: string;
}

type Row = { id: string; job_id: string; reason: string; wanted_on: string | null; note: string | null; requested_by: string | null; created_at: string };
type JobRow = { id: string; job_number: number | null; title: string | null; sites: { address_line1: string | null; suburb: string | null } | null };

export async function loadOpenReturnRequests(supabase: SupabaseClient): Promise<OpenReturnRequest[]> {
  try {
    const { data, error } = await supabase
      .from("job_return_requests")
      .select("id, job_id, reason, wanted_on, note, requested_by, created_at")
      .eq("status", "open")
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) {
      if (!isMissingReturnTable(error)) console.error("return requests read error:", error.code, error.message);
      return [];
    }
    const rows = (data ?? []) as Row[];
    if (rows.length === 0) return [];

    const jobIds = [...new Set(rows.map((r) => r.job_id))];
    const people = [...new Set(rows.map((r) => r.requested_by).filter((v): v is string => !!v))];
    const [jobs, profiles] = await Promise.all([
      supabase.from("jobs").select("id, job_number, title, sites(address_line1, suburb)").in("id", jobIds),
      people.length ? supabase.from("profiles").select("id, full_name").in("id", people) : Promise.resolve({ data: [], error: null }),
    ]);
    const jobById = new Map(((jobs.data ?? []) as unknown as JobRow[]).map((j) => [j.id, j]));
    const nameById = new Map(((profiles.data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));

    return rows.map((r) => {
      const j = jobById.get(r.job_id);
      const site = j?.sites;
      const address = [site?.address_line1, site?.suburb].filter(Boolean).join(", ") || null;
      return {
        id: r.id,
        jobId: r.job_id,
        jobNumber: j?.job_number ?? null,
        jobTitle: j?.title ?? null,
        address,
        reason: r.reason,
        wantedOn: r.wanted_on,
        note: r.note,
        requestedBy: r.requested_by,
        requesterName: r.requested_by ? nameById.get(r.requested_by) ?? null : null,
        createdAt: r.created_at,
      };
    });
  } catch (err) {
    console.error("return requests read failed:", err);
    return [];
  }
}

/** The job page link that opens its Schedule dialog on that person and day. */
export function returnScheduleHref(r: Pick<OpenReturnRequest, "jobId" | "requestedBy" | "wantedOn">): string {
  const params = new URLSearchParams({ schedule: "1" });
  if (r.requestedBy) params.set("tech", r.requestedBy);
  if (r.wantedOn) params.set("day", r.wantedOn);
  return `/dashboard/jobs/${r.jobId}?${params.toString()}`;
}
