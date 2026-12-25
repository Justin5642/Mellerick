import { supabase } from "../../supabase";
import { fromLocalOr } from "./source";
import { numOrNull } from "./rowMap";
import { unwrapRows } from "./unwrap";
import { isExtraWorkNotSwitchedOn } from "../../extraWork";
import type { ExtraWorkMaterialRow, ExtraWorkPhotoRow, ExtraWorkRow } from "../../extraWorkQueue";
import type { OpenClock } from "../../extraWorkClock";

// Extra work reads (0144, draft). Local-first for technicians (the
// tech_extra_work_* streams carry the crew's columns only — no outcome, no
// docket path, no money); office and anyone without a synced mirror read the
// same columns from Supabase. A database without 0144 reads as "not switched
// on": the Extra work button hides and the screen behaves as before.

const ENTRY_COLUMNS =
  "id, job_id, raised_by, status, note, started_at, finished_at, open_reason, ok_requested_at, ok_answered_at, ok_reply_note, sent_at, created_at, updated_at";
const MATERIAL_COLUMNS = "id, entry_id, job_id, option_id, name, quantity, unit, created_by, created_at";

export const SQL_EXTRA_WORK_JOB_IN_MIRROR = `
  SELECT id FROM jobs WHERE id = ?`;

export const SQL_JOB_EXTRA_WORK = `
  SELECT ${ENTRY_COLUMNS} FROM extra_work_entries
  WHERE job_id = ?
  ORDER BY created_at DESC`;

export const SQL_JOB_EXTRA_WORK_MATERIALS = `
  SELECT ${MATERIAL_COLUMNS} FROM extra_work_materials
  WHERE job_id = ?
  ORDER BY created_at`;

export const SQL_JOB_EXTRA_WORK_PHOTOS = `
  SELECT id, extra_work_id, photo_type FROM job_photos
  WHERE job_id = ? AND extra_work_id IS NOT NULL`;

export const SQL_EXTRA_WORK_MATERIAL_OPTIONS = `
  SELECT id, name, unit, sort_order FROM extra_work_material_options
  WHERE is_active = 1
  ORDER BY sort_order, name`;

export const SQL_ANY_EXTRA_WORK_OPTION = `
  SELECT id FROM extra_work_material_options LIMIT 1`;

export const SQL_MY_OPEN_CLOCK_ON_JOB = `
  SELECT id, clock_in, cost_center_id, extra_work_id FROM time_entries
  WHERE staff_id = ? AND job_id = ? AND entry_type = 'work' AND clock_out IS NULL
  ORDER BY clock_in DESC
  LIMIT 1`;

export interface MaterialOption {
  id: string;
  name: string;
  unit: string;
}

const mapEntry = (r: ExtraWorkRow): ExtraWorkRow => ({
  id: r.id,
  job_id: r.job_id,
  raised_by: r.raised_by ?? null,
  status: r.status,
  note: r.note ?? null,
  started_at: r.started_at ?? null,
  finished_at: r.finished_at ?? null,
  open_reason: r.open_reason ?? null,
  ok_requested_at: r.ok_requested_at ?? null,
  ok_answered_at: r.ok_answered_at ?? null,
  ok_reply_note: r.ok_reply_note ?? null,
  sent_at: r.sent_at ?? null,
  created_at: r.created_at,
  updated_at: r.updated_at ?? null,
});

const mapMaterial = (r: ExtraWorkMaterialRow & { quantity: unknown }): ExtraWorkMaterialRow => ({
  id: r.id,
  entry_id: r.entry_id,
  job_id: r.job_id ?? null,
  option_id: r.option_id ?? null,
  name: r.name,
  quantity: numOrNull(r.quantity as number | string | null),
  unit: r.unit ?? null,
  created_by: r.created_by ?? null,
  created_at: r.created_at,
});

/** Run a local read only when the job is in the mirror; otherwise the network. */
async function onDevice<T>(db: { getOptional<R>(sql: string, p?: unknown[]): Promise<R | null> }, jobId: string, local: () => Promise<T>, remote: () => Promise<T>): Promise<T> {
  if (!(await db.getOptional<{ id: string }>(SQL_EXTRA_WORK_JOB_IN_MIRROR, [jobId]))) return remote();
  return local();
}

/** The job's extra work (own and the crew's), newest first. */
export async function listJobExtraWork(jobId: string): Promise<ExtraWorkRow[]> {
  const remote = async () => {
    const res = await supabase.from("extra_work_entries").select(ENTRY_COLUMNS).eq("job_id", jobId).order("created_at", { ascending: false });
    return (unwrapRows(res as never, "listJobExtraWork") as ExtraWorkRow[]).map(mapEntry);
  };
  return fromLocalOr(
    (db) => onDevice(db, jobId, async () => (await db.getAll<ExtraWorkRow>(SQL_JOB_EXTRA_WORK, [jobId])).map(mapEntry), remote),
    remote,
    { roles: ["technician"] }
  );
}

/** Materials on the job's extra work (a docket's row has no quantity). */
export async function listJobExtraWorkMaterials(jobId: string): Promise<ExtraWorkMaterialRow[]> {
  const remote = async () => {
    const res = await supabase.from("extra_work_materials").select(MATERIAL_COLUMNS).eq("job_id", jobId).order("created_at");
    return (unwrapRows(res as never, "listJobExtraWorkMaterials") as (ExtraWorkMaterialRow & { quantity: unknown })[]).map(mapMaterial);
  };
  return fromLocalOr(
    (db) =>
      onDevice(db, jobId, async () => (await db.getAll<ExtraWorkMaterialRow & { quantity: unknown }>(SQL_JOB_EXTRA_WORK_MATERIALS, [jobId])).map(mapMaterial), remote),
    remote,
    { roles: ["technician"] }
  );
}

/** Before / after photos on the job's extra work. Empty on a database without the column. */
export async function listJobExtraWorkPhotos(jobId: string): Promise<ExtraWorkPhotoRow[]> {
  const remote = async () => {
    const res = await supabase.from("job_photos").select("id, extra_work_id, photo_type").eq("job_id", jobId).not("extra_work_id", "is", null);
    if (res.error && isExtraWorkNotSwitchedOn(res.error)) return [];
    return unwrapRows(res as never, "listJobExtraWorkPhotos") as ExtraWorkPhotoRow[];
  };
  return fromLocalOr((db) => onDevice(db, jobId, () => db.getAll<ExtraWorkPhotoRow>(SQL_JOB_EXTRA_WORK_PHOTOS, [jobId]), remote), remote, {
    roles: ["technician"],
  });
}

/** The short pick list of materials (names and units only). */
export async function listExtraWorkMaterialOptions(): Promise<MaterialOption[]> {
  const map = (r: { id: string; name: string; unit: string | null }) => ({ id: r.id, name: r.name, unit: r.unit ?? "each" });
  const remote = async () => {
    const res = await supabase.from("extra_work_material_options").select("id, name, unit, sort_order").eq("is_active", true).order("sort_order").order("name");
    return (unwrapRows(res as never, "listExtraWorkMaterialOptions") as { id: string; name: string; unit: string | null }[]).map(map);
  };
  return fromLocalOr(
    async (db) => {
      const rows = await db.getAll<{ id: string; name: string; unit: string | null }>(SQL_EXTRA_WORK_MATERIAL_OPTIONS);
      return rows.length > 0 ? rows.map(map) : remote();
    },
    remote
  );
}

/** The person's open work entry on this job, with the extra work it is on. */
export async function getMyOpenClockOnJob(staffId: string, jobId: string): Promise<OpenClock | null> {
  type Row = { id: string; clock_in: string; cost_center_id: string | null; extra_work_id?: string | null };
  const toClock = (r: Row | null | undefined): OpenClock | null =>
    r ? { id: r.id, clockInIso: r.clock_in, costCenterId: r.cost_center_id ?? null, extraWorkId: r.extra_work_id ?? null } : null;
  const remote = async () => {
    const q = (cols: string) =>
      supabase.from("time_entries").select(cols).eq("staff_id", staffId).eq("job_id", jobId).eq("entry_type", "work").is("clock_out", null).order("clock_in", { ascending: false }).limit(1);
    let res = await q("id, clock_in, cost_center_id, extra_work_id");
    if (res.error && isExtraWorkNotSwitchedOn(res.error)) res = await q("id, clock_in, cost_center_id");
    const [row] = unwrapRows(res as never, "getMyOpenClockOnJob") as Row[];
    return toClock(row);
  };
  return fromLocalOr(async (db) => toClock(await db.getOptional<Row>(SQL_MY_OPEN_CLOCK_ON_JOB, [staffId, jobId])), remote);
}

// ---------------------------------------------------------------------------
// Switched on? (0144 applied.) Remembered on the phone by lib/extraWorkSwitch.ts.
// ---------------------------------------------------------------------------

/**
 * True when the material list is in the mirror (every role's stream) or the
 * server has the table; false when the server says the table is missing; null
 * when it couldn't be told (offline, never synced).
 */
export async function probeExtraWorkSwitchedOn(): Promise<boolean | null> {
  try {
    const local = await fromLocalOr<boolean | null>(
      async (db) => ((await db.getOptional<{ id: string }>(SQL_ANY_EXTRA_WORK_OPTION)) ? true : null),
      async () => null
    );
    if (local) return true;
    const res = await supabase.from("extra_work_material_options").select("id").limit(1);
    if (res.error) return isExtraWorkNotSwitchedOn(res.error) ? false : null;
    return true;
  } catch {
    return null;
  }
}
