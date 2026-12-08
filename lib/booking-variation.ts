// Repair visits and bookings for a variation (0140, a draft until applied;
// Justin's notebook, 8 Dec 2026). The office ticks "Repair" on a booking —
// finishing it then needs a note of what was done and a photo — and can book
// a technician onto one of the job's variations, so their clock-on picks it.
// Names and ids only — no money.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface BookingVariationOption {
  id: string;
  label: string;
  status: string;
}

export interface BookingExtrasOptions {
  /** False before 0140, or when the reads fail: the controls hide. */
  ready: boolean;
  /** The job's variations that aren't rejected. */
  variations: BookingVariationOption[];
}

const NOT_READY: BookingExtrasOptions = { ready: false, variations: [] };

type VariationRow = { id: string; custom_name: string | null; status: string; variation_types: { name: string } | null };

/** "Rock excavation" (the type's name, else the custom name). */
export function variationLabel(v: { custom_name: string | null; variation_types?: { name: string } | null }): string {
  return v.variation_types?.name?.trim() || v.custom_name?.trim() || "Variation";
}

export async function loadBookingExtrasOptions(supabase: SupabaseClient, jobId: string): Promise<BookingExtrasOptions> {
  try {
    const [probe, variations] = await Promise.all([
      supabase.from("job_bookings").select("is_repair, variation_id").limit(1),
      supabase
        .from("job_variations")
        .select("id, custom_name, status, variation_types(name)")
        .eq("job_id", jobId)
        .neq("status", "rejected")
        .order("logged_at", { ascending: false }),
    ]);
    if (probe.error) return NOT_READY;
    const rows = (variations.error ? [] : (variations.data ?? [])) as unknown as VariationRow[];
    return { ready: true, variations: rows.map((v) => ({ id: v.id, label: variationLabel(v), status: v.status })) };
  } catch {
    return NOT_READY;
  }
}

/** The booking's tag: "Variation: Rock excavation". */
export function bookingVariationLabel(variationId: string | null | undefined, variations: readonly BookingVariationOption[]): string | null {
  if (!variationId) return null;
  return `Variation: ${variations.find((v) => v.id === variationId)?.label ?? "on this job"}`;
}
