import { fetchAllRows } from "@/lib/fetch-all-rows";
import { PO_NOTE_COLUMNS, type PoNote } from "@/lib/po-needed-notes";
import { ATTENDANCE_CHUNK, type AttendanceClient } from "@/lib/booking-attendance-data";

/**
 * The read behind the schedule's red "PO needed" flag (lib/po-needed-notes.ts;
 * Justin, 10 Dec 2026): the candidate jobs' notes from the board's first day
 * on whose text mentions a PO (narrowed in the database by `ilike '%po%'` or
 * "purchase order"; lib/po-needed-notes.ts decides). Run as the CALLER — the
 * board only asks for an office/admin viewer, who reads job_notes under RLS —
 * never the service role.
 *
 * `.in()` in chunks of 100, every chunk paged. null when any read failed: the
 * board then shows no PO flags.
 */
export async function loadPoNotes(client: AttendanceClient, jobIds: readonly string[], fromIso: string): Promise<PoNote[] | null> {
  const ids = Array.from(new Set(jobIds));
  if (ids.length === 0) return [];
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += ATTENDANCE_CHUNK) parts.push(ids.slice(i, i + ATTENDANCE_CHUNK));
  try {
    const results = await Promise.all(
      parts.map((part) =>
        fetchAllRows<unknown>((count) =>
          client
            .from("job_notes")
            .select(PO_NOTE_COLUMNS, count)
            .in("job_id", part)
            .or("content.ilike.%po%,content.ilike.%p.o%,content.ilike.%purchase order%")
            .gte("created_at", fromIso)
            .order("id"),
        ),
      ),
    );
    const rows: PoNote[] = [];
    for (const r of results) {
      if (!r.ok) throw new Error(`po-needed job_notes: ${r.error}`);
      rows.push(...(r.rows as PoNote[]));
    }
    return rows;
  } catch (e) {
    console.error("[schedule] po-needed notes unavailable:", e instanceof Error ? e.message : e);
    return null;
  }
}
