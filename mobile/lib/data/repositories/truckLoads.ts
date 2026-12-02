import type { Outbox } from "../outbox/outbox";
import type { SideEffectOperation } from "../outbox/types";
import type { IdGen } from "../ids";
import { systemTime, type TimeSource } from "../time";
import type { TruckLoadInput } from "../../truckLoads";

// Truck loads through the outbox (UX audit, Dec 2026). A NEW load is queued as
// a side effect to the job's existing POST /api/jobs/[id]/cartage-loads route,
// which is idempotent on the load's id (a second add with the same id is
// answered as saved), so a driver in a dead zone keeps logging and each trip
// lands once there is signal. The route writes as the caller, so RLS and
// 0111's lock trigger decide exactly as before.
//
// Not queued, on purpose: editing or deleting a load (the server must say
// whether it is still a draft), the docket photo (it shows prices — the
// server stores it where technicians can't read it back) and the builder's
// sign-off (signed on the spot, then locked). Those stay online.
//
// No money: the payload is the load's quantities, the truck's NAME (for the
// "waiting to send" row on this phone) and nothing else.

export interface QueueLoadInput extends TruckLoadInput {
  id: string;
}

export class TruckLoadsRepository {
  constructor(
    private outbox: Outbox,
    private ids: IdGen,
    private time: TimeSource = systemTime
  ) {}

  /** Queue a new load; resolves to the outbox op id. */
  async queueAdd(jobId: string, load: QueueLoadInput, truckName: string | null): Promise<string> {
    const op: SideEffectOperation = {
      kind: "side_effect",
      id: this.ids.newId(),
      effect: "cartage-load",
      coalesceKey: `cartage-load:${load.id}`,
      payload: { ...load, jobId, truckName },
      dependsOn: null,
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(op);
    return op.id;
  }
}
