import { BackflowReportsRepository } from "./backflowReports";
import { Outbox } from "../outbox/outbox";
import { InMemoryOutboxStore } from "../outbox/store";
import type { Operation } from "../outbox/types";
import { emptyReportForm } from "../../backflowReport";

describe("BackflowReportsRepository.queueSave", () => {
  it("queues one save to /api/backflow/reports with the staged photo's key and the form", async () => {
    const enqueued: Operation[] = [];
    const outbox = { enqueue: async (op: Operation) => void enqueued.push(op) } as unknown as Outbox;
    const repo = new BackflowReportsRepository(outbox, { newId: () => "op-1" }, { nowMs: () => 42, nowIso: () => "x" });
    const form = { ...emptyReportForm(), serial_number: "ABC123", result: "pass" };
    const id = await repo.queueSave({
      testId: "test-1",
      photoLocalPath: "file:///var/mobile/Containers/Data/Application/OLD/Documents/outbox-attachments/p1.jpg",
      form,
      deviceId: "dev-1",
    });
    expect(id).toBe("op-1");
    expect(enqueued[0]).toMatchObject({
      kind: "side_effect",
      effect: "backflow-report",
      coalesceKey: "backflow-report:test-1",
      createdAt: 42,
      // The key, never the full path — iOS can move the app's folder on update.
      payload: { photoKey: "p1.jpg", data: { serial_number: "ABC123", result: "pass", testId: "test-1", deviceId: "dev-1", jobId: null } },
    });
  });

  it("keeps the queued photo out of the orphan sweep until the save has gone", async () => {
    const box = new Outbox(new InMemoryOutboxStore(), { now: () => 0 } as never);
    const repo = new BackflowReportsRepository(box, { newId: () => "op-9" });
    await repo.queueSave({ testId: "t", photoLocalPath: "file:///docs/outbox-attachments/p9.jpg", form: emptyReportForm() });
    expect([...(await box.referencedAttachmentUris())]).toEqual(["p9.jpg"]);
    await box.markDone("op-9");
    expect([...(await box.referencedAttachmentUris())]).toEqual([]);
  });
});
