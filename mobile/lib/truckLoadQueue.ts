// Truck loads still waiting in this phone's outbox (UX audit, Dec 2026). A new
// load is a side effect (TruckLoadsRepository.queueAdd) that only reaches the
// server's list once it has been sent, so the Truck loads section and Today's
// run lay the queued ones over what they read — the driver sees each trip at
// once, offline included, tagged "Waiting to send".
//
// Quantities only. The payload never carries a price.

import type { Operation } from "./data/outbox/types";
import type { TruckLoad } from "./truckLoads";

/** A load from the outbox, shaped like the server's, with `queued` set. */
export type QueuedTruckLoad = TruckLoad & { queued: true };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** jobId → its loads still waiting to be sent (oldest first). Done and dead operations don't count. */
export function queuedTruckLoads(ops: readonly Operation[]): Map<string, QueuedTruckLoad[]> {
  const out = new Map<string, QueuedTruckLoad[]>();
  const live = ops
    .filter((o) => o.kind === "side_effect" && o.effect === "cartage-load" && o.status !== "done" && o.status !== "dead")
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const o of live) {
    const p = o.payload as Record<string, unknown>;
    const jobId = str(p.jobId);
    const id = str(p.id);
    if (!jobId || !id) continue;
    const load: QueuedTruckLoad = {
      id,
      equipment_id: str(p.equipment_id) ?? "",
      truck: str(p.truckName) ?? "Truck",
      load_date: str(p.load_date) ?? "",
      direction: p.direction === "spoil_out" ? "spoil_out" : "material_in",
      material: str(p.material),
      supplier_id: str(p.supplier_id),
      place: str(p.place),
      from_text: str(p.from_text),
      to_text: str(p.to_text),
      quantity: num(p.quantity),
      unit: p.unit === "m3" || p.unit === "load" ? p.unit : "tonne",
      km: num(p.km),
      docket_number: str(p.docket_number),
      has_docket_photo: false,
      billing: p.billing === "extra" ? "extra" : "included",
      cost_centre: null,
      status: "draft",
      signer_name: null,
      signed_at: null,
      signature_url: null,
      invoice_id: null,
      void_reason: null,
      created_by: null,
      created_by_name: null,
      queued: true,
    };
    const list = out.get(jobId);
    if (list) list.push(load);
    else out.set(jobId, [load]);
  }
  return out;
}

/** The server's loads plus the queued ones it doesn't have yet (by id). */
export function withQueuedLoads<T extends { id: string }>(server: readonly T[], queued: readonly QueuedTruckLoad[] | undefined): (T | QueuedTruckLoad)[] {
  if (!queued || queued.length === 0) return [...server];
  const have = new Set(server.map((l) => l.id));
  return [...server, ...queued.filter((q) => !have.has(q.id))];
}

export function isQueuedLoad(l: { queued?: unknown }): boolean {
  return l.queued === true;
}

/** How many loads are still waiting to send, across every job. */
export function countQueuedLoads(byJob: ReadonlyMap<string, readonly QueuedTruckLoad[]>): number {
  let n = 0;
  for (const list of byJob.values()) n += list.length;
  return n;
}
