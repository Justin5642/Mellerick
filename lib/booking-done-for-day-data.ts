import { fetchAllRows } from "@/lib/fetch-all-rows";
import { DONE_FOR_DAY_SOURCES, DONE_NOTE_COLUMNS, type DoneNote } from "@/lib/booking-done-for-day";
import { ATTENDANCE_CHUNK, type AttendanceClient } from "@/lib/booking-attendance-data";

/**
 * The one read behind "Done for the day" on the schedule board
 * (lib/booking-done-for-day.ts; Justin, 1 Dec 2026): the candidate jobs'
 * "Finish for today" and stage sign-off notes from the board's first day on.
 * Run as the CALLER — the board only asks for an office/admin viewer, and
 * office reads job_notes under RLS — never the service role.
 *
 * Ids, sources and timestamps only — never the note's text. `.in()` in chunks
 * of 100, every chunk paged. null when any read failed: the board then shows
 * no "Done for the day" tags (and "Not attended" stays as computed).
 */
export async function loadDoneNotes(client: AttendanceClient, jobIds: readonly string[], fromIso: string): Promise<DoneNote[] | null> {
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
            .select(DONE_NOTE_COLUMNS, count)
            .in("job_id", part)
            .in("source", DONE_FOR_DAY_SOURCES)
            .gte("created_at", fromIso)
            .order("id"),
        ),
      ),
    );
    const rows: DoneNote[] = [];
    for (const r of results) {
      if (!r.ok) throw new Error(`done-for-day job_notes: ${r.error}`);
      rows.push(...(r.rows as DoneNote[]));
    }
    return rows;
  } catch (e) {
    console.error("[schedule] done-for-day unavailable:", e instanceof Error ? e.message : e);
    return null;
  }
}
