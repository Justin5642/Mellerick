import type { Operation, WriteOperation } from "./data/outbox/types";
import type { OpenClock } from "./extraWorkClock";

// Extra work still in this phone's outbox (0144, draft), laid over what the
// server (or the local mirror) says — so an entry, its photos, materials and a
// docket photo show the moment they are recorded, offline included, and stay
// on screen until they sync. Pure: tested in extraWorkQueue.test.ts. No money.

/** An extra work entry as the crew see it (the tech stream's columns). */
export interface ExtraWorkRow {
  id: string;
  job_id: string;
  raised_by: string | null;
  status: string;
  note: string | null;
  started_at: string | null;
  finished_at: string | null;
  open_reason: string | null;
  ok_requested_at: string | null;
  ok_answered_at: string | null;
  ok_reply_note: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface ExtraWorkMaterialRow {
  id: string;
  entry_id: string;
  job_id: string | null;
  option_id: string | null;
  name: string;
  /** Null on a docket photo's row (the server files the photo; its path never reaches the phone). */
  quantity: number | null;
  unit: string | null;
  created_by: string | null;
  created_at: string;
}

export interface ExtraWorkPhotoRow {
  id: string;
  extra_work_id: string;
  photo_type: string;
}

/** "waiting" = queued (offline, or still sending); "failed" = the server refused it. */
export type QueueState = "waiting" | "failed";

export interface ShownEntry extends ExtraWorkRow {
  /** Something about it is still on this phone. */
  queued: QueueState | null;
}

export interface ShownMaterial extends ExtraWorkMaterialRow {
  queued: QueueState | null;
  docket: boolean;
}

export interface ShownPhoto {
  id: string;
  extraWorkId: string;
  photoType: string;
  /** The file on this phone while it waits to upload. */
  localUri: string | null;
  queued: QueueState | null;
}

const outstanding = (o: Operation) => o.status !== "done";
const stateOf = (o: Operation): QueueState => (o.status === "dead" ? "failed" : "waiting");
const worse = (a: QueueState | null, b: QueueState): QueueState => (a === "failed" || b === "failed" ? "failed" : "waiting");

function writes(ops: readonly Operation[], table: string): WriteOperation[] {
  return ops
    .filter((o): o is WriteOperation => o.kind === "write" && o.table === table && outstanding(o))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Server entries for a job with queued inserts / changes / deletes laid over them. */
export function mergeExtraWork(server: readonly ExtraWorkRow[], ops: readonly Operation[], jobId: string): ShownEntry[] {
  const byId = new Map<string, ShownEntry>(server.map((r) => [r.id, { ...r, queued: null }]));
  const deleted = new Set<string>();
  for (const w of writes(ops, "extra_work_entries")) {
    if (w.op === "delete") {
      deleted.add(w.rowId);
      continue;
    }
    const p = w.payload as Partial<ExtraWorkRow>;
    const cur = byId.get(w.rowId);
    if (!cur) {
      if (w.op !== "insert" || p.job_id !== jobId) continue;
      const created = new Date(w.createdAt).toISOString();
      byId.set(w.rowId, {
        id: w.rowId,
        job_id: jobId,
        raised_by: p.raised_by ?? null,
        status: p.status ?? "draft",
        note: p.note ?? null,
        started_at: p.started_at ?? null,
        finished_at: p.finished_at ?? null,
        open_reason: p.open_reason ?? null,
        ok_requested_at: p.status === "waiting_ok" ? created : null,
        ok_answered_at: null,
        ok_reply_note: null,
        sent_at: null,
        created_at: created,
        updated_at: null,
        queued: stateOf(w),
      });
      continue;
    }
    const next: ShownEntry = { ...cur, queued: worse(cur.queued, stateOf(w)) };
    for (const k of ["status", "note", "started_at", "finished_at", "open_reason"] as const) {
      if (k in p) (next as unknown as Record<string, unknown>)[k] = p[k] ?? null;
    }
    byId.set(w.rowId, next);
  }
  return [...byId.values()].filter((e) => !deleted.has(e.id)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Server materials with queued ones (and docket photos still sending) laid over them. */
export function mergeMaterials(server: readonly ExtraWorkMaterialRow[], ops: readonly Operation[], jobId: string): ShownMaterial[] {
  const byId = new Map<string, ShownMaterial>(server.map((m) => [m.id, { ...m, queued: null, docket: m.quantity == null }]));
  const deleted = new Set<string>();
  for (const w of writes(ops, "extra_work_materials")) {
    if (w.op === "delete") {
      deleted.add(w.rowId);
      continue;
    }
    if (w.op !== "insert" || byId.has(w.rowId)) continue;
    const p = w.payload as Partial<ExtraWorkMaterialRow>;
    if (p.job_id !== jobId || !p.entry_id) continue;
    byId.set(w.rowId, {
      id: w.rowId,
      entry_id: p.entry_id,
      job_id: jobId,
      option_id: p.option_id ?? null,
      name: p.name ?? "",
      quantity: p.quantity ?? null,
      unit: p.unit ?? null,
      created_by: null,
      created_at: new Date(w.createdAt).toISOString(),
      queued: stateOf(w),
      docket: false,
    });
  }
  for (const o of ops) {
    if (o.kind !== "side_effect" || o.effect !== "extra-work-docket" || !outstanding(o)) continue;
    const p = o.payload as { jobId?: string; entryId?: string; materialId?: string };
    if (p.jobId !== jobId || !p.entryId || !p.materialId || byId.has(p.materialId)) continue;
    byId.set(p.materialId, {
      id: p.materialId,
      entry_id: p.entryId,
      job_id: jobId,
      option_id: null,
      name: "Docket photo",
      quantity: null,
      unit: null,
      created_by: null,
      created_at: new Date(o.createdAt).toISOString(),
      queued: stateOf(o),
      docket: true,
    });
  }
  return [...byId.values()].filter((m) => !deleted.has(m.id)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** Server photos with queued ones (still uploading) laid over them. */
export function mergePhotos(server: readonly ExtraWorkPhotoRow[], ops: readonly Operation[], jobId: string): ShownPhoto[] {
  const byId = new Map<string, ShownPhoto>(
    server.map((p) => [p.id, { id: p.id, extraWorkId: p.extra_work_id, photoType: p.photo_type, localUri: null, queued: null }])
  );
  for (const w of writes(ops, "job_photos")) {
    if (w.op !== "insert" || byId.has(w.rowId)) continue;
    const p = w.payload as { job_id?: string; extra_work_id?: string; photo_type?: string };
    if (p.job_id !== jobId || !p.extra_work_id) continue;
    byId.set(w.rowId, { id: w.rowId, extraWorkId: p.extra_work_id, photoType: p.photo_type ?? "general", localUri: w.attachmentLocalPath ?? null, queued: stateOf(w) });
  }
  return [...byId.values()];
}

/**
 * The person's open work entry on this job: the server's (or the mirror's), with
 * queued clock-ons and clock-offs laid over it — a clock-on queued offline a
 * minute ago is open, a server entry with a queued clock-off is not.
 */
export function openClockWithQueue(server: OpenClock | null, ops: readonly Operation[], jobId: string, staffId: string): OpenClock | null {
  const open = new Map<string, OpenClock & { at: number }>();
  if (server) open.set(server.id, { ...server, at: Date.parse(server.clockInIso) });
  for (const w of writes(ops, "time_entries")) {
    if (w.status === "dead") continue;
    const p = w.payload as Record<string, unknown>;
    if (w.op === "insert") {
      if (p.job_id !== jobId || p.staff_id !== staffId || (p.entry_type ?? "work") !== "work" || p.clock_out) continue;
      const clockInIso = String(p.clock_in ?? "");
      open.set(w.rowId, {
        id: w.rowId,
        clockInIso,
        costCenterId: (p.cost_center_id as string | null) ?? null,
        extraWorkId: (p.extra_work_id as string | null) ?? null,
        at: Date.parse(clockInIso),
      });
    } else if (w.op === "update" && p.clock_out) {
      open.delete(w.rowId);
    } else if (w.op === "delete") {
      open.delete(w.rowId);
    }
  }
  const latest = [...open.values()].sort((a, b) => b.at - a.at)[0];
  if (!latest) return null;
  const { at: _at, ...rest } = latest;
  void _at;
  return rest;
}

