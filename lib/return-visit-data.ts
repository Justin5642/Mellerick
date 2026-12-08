// Reads for the office's list of return visit requests (0138, a draft until
// applied). Run as the CALLER (RLS: office/admin read every request), named
// columns only. A missing table or a failed read = an empty list — the
// schedule page never breaks over it. No money.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingReturnPoColumn, isMissingReturnTable } from "./return-visit";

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
  /** 0140, a draft: the repair needs a PO from the builder before it's done. */
  poNeeded: boolean;
  /** 0140: when the office marked the builder's PO received. */
  poReceivedAt: string | null;
}

type Row = {
  id: string;
  job_id: string;
  reason: string;
  wanted_on: string | null;
  note: string | null;
  requested_by: string | null;
  created_at: string;
  po_needed?: boolean | null;
  po_received_at?: string | null;
};

const BASE_COLUMNS = "id, job_id, reason, wanted_on, note, requested_by, created_at";


type JobRow = { id: string; job_number: number | null; title: string | null; sites: { address_line1: string | null; suburb: string | null } | null };

export async function loadOpenReturnRequests(supabase: SupabaseClient): Promise<OpenReturnRequest[]> {
  try {
    const read = (columns: string) =>
      supabase.from("job_return_requests").select(columns).eq("status", "open").order("created_at", { ascending: true }).limit(200);
    let { data, error } = await read(`${BASE_COLUMNS}, po_needed, po_received_at`);
    if (isMissingReturnPoColumn(error)) ({ data, error } = await read(BASE_COLUMNS));
    if (error) {
      if (!isMissingReturnTable(error)) console.error("return requests read error:", error.code, error.message);
      return [];
    }
    const rows = (data ?? []) as unknown as Row[];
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
        poNeeded: r.po_needed === true,
        poReceivedAt: r.po_received_at ?? null,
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

/**
 * Jobs waiting on a builder's PO for repair work (0140): a return visit asked
 * with "PO needed" that isn't dismissed and whose PO the office hasn't marked
 * received. Job id → how many. Empty before 0140 or on any failure.
 */
export async function loadPoNeededByJob(supabase: SupabaseClient, jobIds: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const ids = [...new Set(jobIds)];
  if (ids.length === 0) return out;
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await supabase
        .from("job_return_requests")
        .select("job_id")
        .in("job_id", ids.slice(i, i + 100))
        .eq("po_needed", true)
        .is("po_received_at", null)
        .neq("status", "dismissed");
      if (error) {
        if (!isMissingReturnTable(error) && !isMissingReturnPoColumn(error)) console.error("PO needed read error:", error.code, error.message);
        return {};
      }
      for (const r of (data ?? []) as { job_id: string }[]) out[r.job_id] = (out[r.job_id] ?? 0) + 1;
    }
    return out;
  } catch (err) {
    console.error("PO needed read failed:", err);
    return {};
  }
}
