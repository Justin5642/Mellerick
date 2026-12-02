// Rework bookings (0131, draft; Justin, 2 Dec 2026): a booking can be "rework for a
// mistake". The booking keeps its cost centre (e.g. Below Ground); the database
// links the work clocked on it to the mistake (mistake_cost_lines, booking_id
// set), so it counts as the mistake's cost inside that cost centre and against
// the job's profit (lib/job-ledger.ts shows mistakes as part of cost).
//
// Office/admin only: technicians read no mistake (0119), and the Schedule
// dialog is office/admin. Names and ids only — no money here.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface ReworkMistake {
  id: string;
  description: string;
  status: string;
  occurred_on: string | null;
}

export interface ReworkOptions {
  /** False before 0131 (or 0119), or when the reads fail: the picker hides. */
  ready: boolean;
  mistakes: ReworkMistake[];
  categories: { id: string; name: string }[];
}

const NOT_READY: ReworkOptions = { ready: false, mistakes: [], categories: [] };

/** The job's mistakes and the categories, if rework bookings are switched on. */
export async function loadReworkOptions(supabase: SupabaseClient, jobId: string): Promise<ReworkOptions> {
  try {
    const [probe, mistakes, categories] = await Promise.all([
      supabase.from("job_bookings").select("mistake_id").limit(1),
      supabase.from("job_mistakes").select("id, description, status, occurred_on").eq("job_id", jobId).order("occurred_on", { ascending: false }),
      supabase.from("mistake_categories").select("id, name").eq("is_active", true).order("sort_order"),
    ]);
    if (probe.error || mistakes.error || categories.error) return NOT_READY;
    return {
      ready: true,
      mistakes: (mistakes.data ?? []) as ReworkMistake[],
      categories: (categories.data ?? []) as { id: string; name: string }[],
    };
  } catch {
    return NOT_READY;
  }
}

/** "Rework: drain laid at wrong fall" — the booking's one-line tag. */
export function reworkLabel(mistakeId: string | null | undefined, mistakes: readonly Pick<ReworkMistake, "id" | "description">[]): string | null {
  if (!mistakeId) return null;
  const m = mistakes.find((x) => x.id === mistakeId);
  if (!m) return "Rework for a mistake";
  const d = m.description.trim();
  return `Rework: ${d.length > 60 ? `${d.slice(0, 60)}…` : d}`;
}
