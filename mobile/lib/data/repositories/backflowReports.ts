import type { Outbox } from "../outbox/outbox";
import type { SideEffectOperation } from "../outbox/types";
import type { IdGen } from "../ids";
import { systemTime, type TimeSource } from "../time";
import { attachmentKey } from "../outbox/orphanAttachments";
import type { ReportForm } from "../../backflowReport";

// A backflow test logged from the photo of its signed report, through the
// outbox (14 Dec 2026, "does the photo save and upload in bad reception?").
//
// Queued as ONE side effect to the web's existing POST /api/backflow/reports
// (multipart: the photo + the form), which finds or adds the device, stores
// the photo and writes the test as the caller, and answers a retry with the
// same test (idempotent on testId). So a tester in a dead zone saves on the
// spot and it lands when there is signal.
//
// The photo is staged in outbox-attachments/ (persistOutboxAttachment) and
// named by its key in `photoKey`, which Outbox.referencedAttachmentUris counts,
// so the orphan sweep keeps it until the save has gone. The gateway deletes it
// once the server has the test. No money.

export interface QueueBackflowReportInput {
  testId: string;
  /** Durable staged copy of the report photo (outbox-attachments/…). */
  photoLocalPath: string;
  form: ReportForm;
  deviceId?: string | null;
  jobId?: string | null;
}

export class BackflowReportsRepository {
  constructor(
    private outbox: Outbox,
    private ids: IdGen,
    private time: TimeSource = systemTime
  ) {}

  /** Queue the save; resolves to the outbox op id. */
  async queueSave(input: QueueBackflowReportInput): Promise<string> {
    const op: SideEffectOperation = {
      kind: "side_effect",
      id: this.ids.newId(),
      effect: "backflow-report",
      coalesceKey: `backflow-report:${input.testId}`,
      payload: {
        photoKey: attachmentKey(input.photoLocalPath),
        data: { ...input.form, testId: input.testId, deviceId: input.deviceId ?? null, jobId: input.jobId ?? null },
      },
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
