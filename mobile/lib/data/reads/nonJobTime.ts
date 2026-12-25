import { supabase } from "../../supabase";
import { fromLocalOr } from "./source";
import { unwrapRows } from "./unwrap";
import type { OpenNonJob } from "../../nonJobTime";

// The person's open non-job entry (0145 — a draft, not applied yet). Local
// first: tech_non_job_time carries the caller's own rows. Before 0145 (no
// table) the remote read answers null — the button then still offers itself
// and the server refuses the queued write, which is reported.

export const SQL_MY_OPEN_NON_JOB = `
  SELECT id, code, clock_in FROM non_job_time
  WHERE staff_id = ? AND clock_out IS NULL
  ORDER BY clock_in DESC
  LIMIT 1`;

const MISSING = new Set(["42P01", "PGRST205"]);

export async function getMyOpenNonJob(staffId: string): Promise<OpenNonJob | null> {
  return fromLocalOr(
    async (db) => {
      const row = await db.getOptional<{ id: string; code: string; clock_in: string }>(SQL_MY_OPEN_NON_JOB, [staffId]);
      return row ? { id: row.id, code: row.code, clockInIso: row.clock_in } : null;
    },
    async () => {
      const res = await supabase
        .from("non_job_time")
        .select("id, code, clock_in")
        .eq("staff_id", staffId)
        .is("clock_out", null)
        .order("clock_in", { ascending: false })
        .limit(1);
      if (res.error && MISSING.has((res.error as { code?: string }).code ?? "")) return null;
      const [row] = unwrapRows(res as never, "getMyOpenNonJob") as unknown as { id: string; code: string; clock_in: string }[];
      return row ? { id: row.id, code: row.code, clockInIso: row.clock_in } : null;
    }
  );
}
