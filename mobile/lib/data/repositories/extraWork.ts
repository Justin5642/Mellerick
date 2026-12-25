import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { SideEffectOperation, WriteOp, WriteOperation } from "../outbox/types";
import { systemTime, type TimeSource } from "../time";
import { attachmentKey } from "../outbox/orphanAttachments";
import type { TimeEntriesRepository } from "./timeEntries";
import type { ClockFix } from "../../clockFix";
import { planExtraWorkFinish, planExtraWorkStart, type FinishPlan, type OpenClock, type StartMemory, type StartPlan } from "../../extraWorkClock";

// Extra work (0144, draft — Justin's spec: "nothing extra goes unrecorded; the
// crew never decide what to call it"). Every step goes through the outbox, so
// it works with no signal and is never lost:
//
//   entry     extra_work_entries insert (client UUID) then plain updates — the
//             outbox makes an update wait for a still-queued insert by itself.
//   photos    JobPhotosRepository.add with extra_work_id, waiting for the
//             entry's insert (the photo references it) — see useExtraWork.
//   materials extra_work_materials insert/delete; job_id is filled by 0144's
//             trigger but sent too, so the queued row shows on this phone.
//   docket    ONE side effect, extra-work-docket: a multipart POST of the staged
//             photo — it shows prices, so it is a money document and never a
//             job photo. The server files it and adds the material row
//             (idempotent on materialId). The photo is payload.photoKey, which
//             Outbox.referencedAttachmentUris keeps out of the orphan sweep.
//   clock     start / finish switch the job clock (lib/extraWorkClock.ts):
//             clock off + clock on at the same instant, the clock-on waiting
//             for the clock-off (one open work entry per job, 0090) and the
//             first step waiting for the entry's insert (extra_work_id references it).
//
// A write to a database without 0144's tables is refused, dead-letters and is
// reported — never dropped silently. No money anywhere.

export type CrewStatus = "draft" | "waiting_ok" | "sent" | "still_open";

export interface EntryPatch {
  note?: string | null;
  status?: CrewStatus;
  started_at?: string | null;
  finished_at?: string | null;
  open_reason?: string | null;
}

export class ExtraWorkRepository {
  constructor(
    private outbox: Outbox,
    private ids: IdGen,
    private timeEntries: TimeEntriesRepository,
    private time: TimeSource = systemTime
  ) {}

  /** A new id for an entry the flow is about to record. */
  newEntryId(): string {
    return this.ids.newId();
  }

  /** Queue the entry. Resolves to the insert's op id (photos and the clock wait for it). */
  async create(input: { id: string; jobId: string; raisedBy: string; status?: "draft" | "waiting_ok"; note?: string | null }): Promise<string> {
    return this.write("extra_work_entry", "extra_work_entries", input.id, "insert", {
      job_id: input.jobId,
      raised_by: input.raisedBy,
      status: input.status ?? "draft",
      note: input.note?.trim() || null,
    });
  }

  /** Change the crew's own fields (never the office's). */
  async update(id: string, patch: EntryPatch): Promise<string> {
    const payload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) payload[k] = typeof v === "string" ? v.trim() || null : v;
    return this.write("extra_work_entry", "extra_work_entries", id, "update", payload);
  }

  /** Throw away a draft (RLS: only a draft, only whoever recorded it). */
  async remove(id: string): Promise<void> {
    await this.write("extra_work_entry", "extra_work_entries", id, "delete", {});
  }

  /** The op id of the entry's insert while it is still queued, else null (synced — nothing to wait for). */
  async pendingInsert(entryId: string): Promise<string | null> {
    return this.outbox.pendingInsertOpId("extra_work_entries", entryId);
  }

  async addMaterial(input: { entryId: string; jobId: string; optionId: string | null; name: string; quantity: number; unit: string | null }): Promise<string> {
    const id = this.ids.newId();
    const dependsOn = await this.pendingInsert(input.entryId);
    await this.write(
      "extra_work_material",
      "extra_work_materials",
      id,
      "insert",
      {
        entry_id: input.entryId,
        job_id: input.jobId,
        option_id: input.optionId,
        name: input.name.trim(),
        quantity: input.quantity,
        unit: input.unit,
      },
      dependsOn
    );
    return id;
  }

  async removeMaterial(id: string): Promise<void> {
    await this.write("extra_work_material", "extra_work_materials", id, "delete", {});
  }

  /** Queue a docket photo (staged in outbox-attachments/). Resolves to the material id it becomes. */
  async queueDocket(input: { jobId: string; entryId: string; photoLocalPath: string }): Promise<{ materialId: string; opId: string }> {
    const materialId = this.ids.newId();
    const op: SideEffectOperation = {
      kind: "side_effect",
      id: this.ids.newId(),
      effect: "extra-work-docket",
      coalesceKey: `extra-work-docket:${materialId}`,
      payload: { jobId: input.jobId, entryId: input.entryId, materialId, photoKey: attachmentKey(input.photoLocalPath) },
      dependsOn: await this.pendingInsert(input.entryId),
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(op);
    return { materialId, opId: op.id };
  }

  /**
   * Start: take the time out of the job clock (see the header). Returns the plan
   * and what to remember for Finish (null when nothing changed).
   */
  async start(input: {
    entryId: string;
    jobId: string;
    staffId: string;
    open: OpenClock | null;
    fix?: ClockFix | null;
  }): Promise<{ plan: StartPlan; memory: StartMemory | null }> {
    const plan = planExtraWorkStart(input.entryId, input.open, this.time.nowIso());
    const entryOp = await this.pendingInsert(input.entryId);
    let memory: StartMemory | null = null;
    if (plan.kind === "switch" && input.open) {
      const offOp = await this.timeEntries.clockOutOp({
        entryId: input.open.id,
        clockInIso: input.open.clockInIso,
        atIso: plan.atIso,
        fix: input.fix,
        dependsOn: entryOp,
      });
      const timeEntryId = await this.timeEntries.clockIn({
        jobId: input.jobId,
        staffId: input.staffId,
        costCenterId: plan.costCenterId,
        atIso: plan.atIso,
        fix: input.fix,
        extraWorkId: input.entryId,
        dependsOn: offOp,
      });
      memory = { timeEntryId, wasClockedOn: true, costCenterId: plan.costCenterId };
    } else if (plan.kind === "clock-on") {
      const timeEntryId = await this.timeEntries.clockIn({
        jobId: input.jobId,
        staffId: input.staffId,
        costCenterId: null,
        atIso: plan.atIso,
        fix: input.fix,
        extraWorkId: input.entryId,
        dependsOn: entryOp,
      });
      memory = { timeEntryId, wasClockedOn: false, costCenterId: null };
    }
    await this.update(input.entryId, { started_at: plan.kind === "already" ? this.time.nowIso() : plan.atIso });
    return { plan, memory };
  }

  /** Finish: put the job clock back as it was before Start, and record the finish time. */
  async finish(input: {
    entryId: string;
    jobId: string;
    staffId: string;
    open: OpenClock | null;
    memory: StartMemory | null;
    fix?: ClockFix | null;
  }): Promise<FinishPlan> {
    const plan = planExtraWorkFinish(input.entryId, input.open, input.memory, this.time.nowIso());
    if (plan.kind !== "none" && input.open) {
      const offOp = await this.timeEntries.clockOutOp({ entryId: input.open.id, clockInIso: input.open.clockInIso, atIso: plan.atIso, fix: input.fix });
      if (plan.kind === "switch-back") {
        await this.timeEntries.clockIn({
          jobId: input.jobId,
          staffId: input.staffId,
          costCenterId: plan.costCenterId,
          atIso: plan.atIso,
          fix: input.fix,
          dependsOn: offOp,
        });
      }
    }
    await this.update(input.entryId, { finished_at: plan.atIso });
    return plan;
  }

  private async write(
    aggregate: WriteOperation["aggregate"],
    table: string,
    rowId: string,
    op: WriteOp,
    payload: Record<string, unknown>,
    dependsOn: string | null = null
  ): Promise<string> {
    const id = this.ids.newId();
    const w: WriteOperation = {
      kind: "write",
      id,
      rowId,
      aggregate,
      op,
      table,
      payload,
      ...(dependsOn ? { dependsOn } : {}),
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(w);
    return id;
  }
}
