import { TruckLoadsRepository } from "./truckLoads";
import type { Outbox } from "../outbox/outbox";
import type { Operation } from "../outbox/types";

describe("TruckLoadsRepository.queueAdd", () => {
  it("queues one side effect to the job's cartage-loads route, keyed on the load id", async () => {
    const enqueued: Operation[] = [];
    const outbox = { enqueue: async (op: Operation) => void enqueued.push(op) } as unknown as Outbox;
    const repo = new TruckLoadsRepository(outbox, { newId: () => "op-1" }, { nowMs: () => 42, nowIso: () => "x" });
    const id = await repo.queueAdd(
      "job-1",
      {
        id: "load-1",
        equipment_id: "truck-1",
        load_date: "2026-12-02",
        direction: "spoil_out",
        material: null,
        supplier_id: null,
        place: "Wollert tip",
        from_text: null,
        to_text: null,
        quantity: 8,
        unit: "m3",
        km: 22,
        docket_number: null,
        billing: "extra",
      },
      "Isuzu 8t"
    );
    expect(id).toBe("op-1");
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      kind: "side_effect",
      effect: "cartage-load",
      coalesceKey: "cartage-load:load-1",
      status: "pending",
      createdAt: 42,
      payload: { jobId: "job-1", id: "load-1", quantity: 8, unit: "m3", truckName: "Isuzu 8t" },
    });
  });
});
