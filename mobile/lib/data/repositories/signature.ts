import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { WriteOperation, SideEffectOperation } from "../outbox/types";
import { systemTime, type TimeSource } from "../time";
import { stageSignOffNote, STAGE_SIGNOFF_SOURCE } from "../../stageCompletion";

const BUCKET = "job-photos";

export interface SignOffInput {
  jobId: string;
  uploadedBy: string;
  signerName: string;
  /** A durable local PNG file (the signature image). */
  localUri: string;
  /** Localized date label for completion_notes (e.g. new Date().toLocaleDateString("en-AU")). */
  signedOffDate: string;
  /** Stage completion (lib/stageCompletion.ts). Absent = close the whole job, as before. */
  stages?: StageSignOff;
}

/**
 * Which stages this sign-off completes (Justin, 22 Nov 2026). `closesJob`
 * false = only these stages: no jobs update is queued and the job stays open.
 */
export interface StageSignOff {
  completed: { id: string; name: string }[];
  closesJob: boolean;
  /** Open stages left, for the job note when the job stays open. */
  remainingNames: string[];
}

/**
 * The completion note for a job the technician signed off themselves because
 * the customer wasn't there (2 Nov 2026: "9 times out of 10, the customer is
 * not there when we finish the job").
 */
export function technicianSignOffNote(technicianName: string | null, signedOffDate: string): string {
  const who = technicianName?.trim() ? `technician ${technicianName.trim()}` : "the technician";
  return `Signed off by ${who} on ${signedOffDate} (customer not on site)`;
}

/** The job note left by "Finish for today" on a multi-day job. */
export function dayFinishNote(input: { date: string; note: string; stagesCompleted: string[] }): string {
  const lines = [`Finished for today (${input.date})${input.note.trim() ? `: ${input.note.trim()}` : ""}`];
  if (input.stagesCompleted.length) lines.push(`Stage complete: ${input.stagesCompleted.join(", ")}`);
  return lines.join("\n");
}

export const DAY_FINISH_SOURCE = "day_finish";

// Offline-first job completion via customer signature — a compound write mirroring
// the web/mobile handleOK: (1) the signature image as an attachment insert into
// job_photos, (2) a jobs UPDATE marking the job completed + ready to invoice,
// (3) a coalesced sync-calendar side-effect that runs after the jobs update. All
// durable so a sign-off in a no-signal basement completes and syncs on reconnect.
export class SignatureRepository {
  constructor(
    private outbox: Outbox,
    private ids: IdGen,
    private time: TimeSource = systemTime
  ) {}

  async signOff(input: SignOffInput): Promise<{ photoId: string; storagePath: string }> {
    const photoRowId = this.ids.newId();
    const storagePath = `${input.jobId}/signature_${photoRowId}.png`;
    const caption = input.signerName || "Customer signature";

    // 1) the signature image (upload-before-row into job_photos).
    const photoOpId = this.ids.newId();
    const photoOp: WriteOperation = {
      kind: "write",
      id: photoOpId,
      rowId: photoRowId,
      aggregate: "job_photo",
      op: "insert",
      table: "job_photos",
      attachmentLocalPath: input.localUri,
      payload: {
        bucket: BUCKET,
        storage_path: storagePath,
        job_id: input.jobId,
        uploaded_by: input.uploadedBy,
        photo_type: "signature",
        caption,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(photoOp);

    const stages = input.stages;
    if (stages && !stages.closesJob) {
      // Only these stages: the job stays open. The note and the stages wait
      // for the signature image, as the job update does below.
      await this.stagesOnly(input.jobId, input.uploadedBy, stages, `customer ${input.signerName || "Customer"}`, input.signedOffDate, photoOpId);
      return { photoId: photoRowId, storagePath };
    }

    // 2) mark the job completed — GATED on the signature image landing first
    //    (dependsOn photoOp). This preserves the web invariant: the old handleOK
    //    aborted before completing the job if the signature upload failed, so a
    //    job is never marked completed + ready_to_invoice without its signature
    //    on file. Failure now leaves the job incomplete (safe) rather than
    //    invoice-ready-without-proof.
    const jobsOpId = this.ids.newId();
    const jobsOp: WriteOperation = {
      kind: "write",
      id: jobsOpId,
      rowId: input.jobId,
      aggregate: "job",
      op: "update",
      table: "jobs",
      dependsOn: photoOpId,
      payload: {
        completion_notes: `Signed off by: ${input.signerName || "Customer"} on ${input.signedOffDate}`,
        status: "completed",
        actual_end: this.time.nowIso(),
        ready_to_invoice: true,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(jobsOp);

    // 3) resync the calendar once the job is marked completed.
    const calOp: SideEffectOperation = {
      kind: "side_effect",
      id: this.ids.newId(),
      effect: "sync-calendar",
      coalesceKey: `sync-calendar:${input.jobId}`,
      payload: { jobId: input.jobId },
      dependsOn: jobsOpId,
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(calOp);

    await this.stageCompletes(input.jobId, stages?.completed ?? [], jobsOpId);

    return { photoId: photoRowId, storagePath };
  }

  /**
   * End of a day on a multi-day job (Justin, 4 Nov 2026): a dated note of what
   * was done, and any stages finished — the job stays open. Each stage goes to
   * the server as its own side effect, carrying when it was tapped, so a stage
   * finished with no signal lands later with the right time.
   */
  async finishForToday(input: {
    jobId: string;
    authorId: string;
    date: string;
    note: string;
    stages: { id: string; name: string }[];
    /** "Someone needs to come back" (0138, a draft until applied). */
    returnVisit?: { reason: string; wantedOn: string | null; note: string | null; poNeeded?: boolean } | null;
  }): Promise<void> {
    await this.outbox.enqueue({
      kind: "write",
      id: this.ids.newId(),
      rowId: this.ids.newId(),
      aggregate: "job_note",
      op: "insert",
      table: "job_notes",
      payload: {
        job_id: input.jobId,
        author_id: input.authorId,
        content: dayFinishNote({ date: input.date, note: input.note, stagesCompleted: input.stages.map((s) => s.name) }),
        source: DAY_FINISH_SOURCE,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    });
    await this.stageCompletes(input.jobId, input.stages);
    if (input.returnVisit) {
      const requestId = this.ids.newId();
      await this.outbox.enqueue({
        kind: "side_effect",
        id: this.ids.newId(),
        effect: "return-request",
        coalesceKey: `return-request:${requestId}`,
        payload: {
          jobId: input.jobId,
          id: requestId,
          reason: input.returnVisit.reason,
          wantedOn: input.returnVisit.wantedOn,
          note: input.returnVisit.note,
          ...(input.returnVisit.poNeeded ? { poNeeded: true } : {}),
        },
        status: "pending",
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: this.time.nowMs(),
      });
    }
  }

  /**
   * The customer isn't there: the technician completes the job themselves. The
   * same job update and calendar resync as signOff, with no signature image to
   * wait for.
   */
  async completeAsTechnician(input: {
    jobId: string;
    technicianName: string | null;
    signedOffDate: string;
    /** Stage completion; absent = close the whole job, as before. */
    stages?: StageSignOff;
    /** Author of the job note when only stages complete. */
    authorId?: string;
  }): Promise<void> {
    if (input.stages && !input.stages.closesJob) {
      const who = input.technicianName?.trim() ? `technician ${input.technicianName.trim()}` : "the technician";
      await this.stagesOnly(input.jobId, input.authorId ?? null, input.stages, `${who} (customer not on site)`, input.signedOffDate);
      return;
    }
    const jobsOpId = this.ids.newId();
    await this.outbox.enqueue({
      kind: "write",
      id: jobsOpId,
      rowId: input.jobId,
      aggregate: "job",
      op: "update",
      table: "jobs",
      payload: {
        completion_notes: technicianSignOffNote(input.technicianName, input.signedOffDate),
        status: "completed",
        actual_end: this.time.nowIso(),
        ready_to_invoice: true,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    });
    await this.outbox.enqueue({
      kind: "side_effect",
      id: this.ids.newId(),
      effect: "sync-calendar",
      coalesceKey: `sync-calendar:${input.jobId}`,
      payload: { jobId: input.jobId },
      dependsOn: jobsOpId,
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    });
    await this.stageCompletes(input.jobId, input.stages?.completed ?? [], jobsOpId);
  }

  /**
   * Some stages signed off, the job stays open: a job note saying which (and
   * who signed), and one stage-complete call per stage. No jobs update.
   */
  private async stagesOnly(
    jobId: string,
    authorId: string | null,
    stages: StageSignOff,
    signedOffBy: string,
    date: string,
    dependsOn?: string
  ): Promise<void> {
    await this.outbox.enqueue({
      kind: "write",
      id: this.ids.newId(),
      rowId: this.ids.newId(),
      aggregate: "job_note",
      op: "insert",
      table: "job_notes",
      dependsOn,
      payload: {
        job_id: jobId,
        author_id: authorId,
        content: stageSignOffNote({
          stageNames: stages.completed.map((s) => s.name),
          signedOffBy,
          date,
          remainingNames: stages.remainingNames,
        }),
        source: STAGE_SIGNOFF_SOURCE,
      },
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    });
    await this.stageCompletes(jobId, stages.completed, dependsOn);
  }

  /** One stage-complete call per stage, stamped with when it was tapped. */
  private async stageCompletes(jobId: string, stages: { id: string }[], dependsOn?: string): Promise<void> {
    for (const stage of stages) {
      await this.outbox.enqueue({
        kind: "side_effect",
        id: this.ids.newId(),
        effect: "stage-complete",
        coalesceKey: `stage-complete:${stage.id}`,
        payload: { jobId, stageId: stage.id, completedAt: this.time.nowIso() },
        dependsOn,
        status: "pending",
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: this.time.nowMs(),
      });
    }
  }
}
