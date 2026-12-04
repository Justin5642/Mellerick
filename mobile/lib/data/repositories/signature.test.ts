import { SignatureRepository, dayFinishNote, technicianSignOffNote } from "./signature";
import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { Operation, WriteOperation, SideEffectOperation } from "../outbox/types";
import type { TimeSource } from "../time";

function seqIds(): IdGen {
  let n = 0;
  return { newId: () => `id-${++n}` };
}
const fixedTime = (ms = 1_000, iso = "2026-07-22T10:00:00.000Z"): TimeSource => ({ nowMs: () => ms, nowIso: () => iso });

function captureOutbox(): { outbox: Outbox; ops: Operation[] } {
  const ops: Operation[] = [];
  const outbox = { enqueue: jest.fn(async (op: Operation) => void ops.push(op)) } as unknown as Outbox;
  return { outbox, ops };
}
const writes = (ops: Operation[]) => ops.filter((o): o is WriteOperation => o.kind === "write");
const sides = (ops: Operation[]) => ops.filter((o): o is SideEffectOperation => o.kind === "side_effect");

describe("SignatureRepository", () => {
  it("signOff enqueues the signature photo, the job-completed update, and a dependent sync-calendar", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    const { photoId, storagePath } = await repo.signOff({
      jobId: "j1",
      uploadedBy: "u1",
      signerName: "John Smith",
      localUri: "file:///doc/outbox/sig.png",
      signedOffDate: "22/07/2026",
    });

    expect(photoId).toBe("id-1");
    expect(storagePath).toBe("j1/signature_id-1.png");

    const [photo, jobUpdate] = writes(ops);
    // 1) signature image
    expect(photo).toMatchObject({ op: "insert", table: "job_photos", rowId: "id-1", attachmentLocalPath: "file:///doc/outbox/sig.png" });
    // completion is GATED on the signature image landing (no invoice-ready job
    // without proof of sign-off).
    expect(jobUpdate.dependsOn).toBe(photo.id);
    expect(photo.payload).toEqual({
      bucket: "job-photos",
      storage_path: "j1/signature_id-1.png",
      job_id: "j1",
      uploaded_by: "u1",
      photo_type: "signature",
      caption: "John Smith",
    });
    // 2) job completion
    expect(jobUpdate).toMatchObject({ op: "update", table: "jobs", rowId: "j1", aggregate: "job" });
    expect(jobUpdate.payload).toEqual({
      completion_notes: "Signed off by: John Smith on 22/07/2026",
      status: "completed",
      actual_end: "2026-07-22T10:00:00.000Z",
      ready_to_invoice: true,
    });
    // 3) calendar resync depends on the job update
    const [cal] = sides(ops);
    expect(cal.effect).toBe("sync-calendar");
    expect(cal.coalesceKey).toBe("sync-calendar:j1");
    expect(cal.payload).toEqual({ jobId: "j1" });
    expect(cal.dependsOn).toBe(jobUpdate.id);
  });

  it("falls back to 'Customer' labels when no signer name is given", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    await repo.signOff({ jobId: "j1", uploadedBy: "u1", signerName: "", localUri: "file:///s.png", signedOffDate: "22/07/2026" });
    const [photo, jobUpdate] = writes(ops);
    expect(photo.payload.caption).toBe("Customer signature");
    expect(jobUpdate.payload.completion_notes).toBe("Signed off by: Customer on 22/07/2026");
  });

  it("completeAsTechnician completes the job with no signature to wait for, then resyncs the calendar", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    await repo.completeAsTechnician({ jobId: "j1", technicianName: "Brodie Unwin", signedOffDate: "03/11/2026" });
    const [jobUpdate] = writes(ops);
    expect(writes(ops)).toHaveLength(1);
    expect(jobUpdate.table).toBe("jobs");
    expect(jobUpdate.dependsOn).toBeUndefined();
    expect(jobUpdate.payload).toMatchObject({
      status: "completed",
      ready_to_invoice: true,
      completion_notes: "Signed off by technician Brodie Unwin on 03/11/2026 (customer not on site)",
    });
    const cal = ops.find((o) => o.kind === "side_effect")!;
    expect(cal.dependsOn).toBe(jobUpdate.id);
  });

  it("names 'the technician' when the name isn't known", () => {
    expect(technicianSignOffNote(null, "03/11/2026")).toBe("Signed off by the technician on 03/11/2026 (customer not on site)");
  });

  it("finishForToday leaves a dated day note and one stage-complete call per stage, and completes nothing", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    await repo.finishForToday({
      jobId: "j1",
      authorId: "u1",
      date: "04/11/2026",
      note: "Sewer laid to boundary",
      stages: [{ id: "s1", name: "Sewer" }],
    });
    const [note] = writes(ops);
    expect(writes(ops)).toHaveLength(1);
    expect(note.table).toBe("job_notes");
    expect(note.payload).toEqual({
      job_id: "j1",
      author_id: "u1",
      source: "day_finish",
      content: "Finished for today (04/11/2026): Sewer laid to boundary\nStage complete: Sewer",
    });
    const stage = ops.find((o) => o.kind === "side_effect")!;
    expect(stage).toMatchObject({ effect: "stage-complete", coalesceKey: "stage-complete:s1" });
    expect(stage.payload).toEqual({ jobId: "j1", stageId: "s1", completedAt: "2026-07-22T10:00:00.000Z" });
    expect(ops.some((o) => o.kind === "write" && o.table === "jobs")).toBe(false);
  });

  it("finishForToday with a return visit queues one return-request to the office (0138)", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    await repo.finishForToday({
      jobId: "j1",
      authorId: "u1",
      date: "04/12/2026",
      note: "Most of it done",
      stages: [],
      returnVisit: { reason: "not_finished", wantedOn: "2026-12-05", note: "Hook-up left" },
    });
    const effects = ops.filter((o) => o.kind === "side_effect");
    expect(effects).toHaveLength(1);
    const req = effects[0];
    expect(req.effect).toBe("return-request");
    expect(req.payload).toMatchObject({ jobId: "j1", reason: "not_finished", wantedOn: "2026-12-05", note: "Hook-up left" });
    expect(typeof req.payload.id).toBe("string");
    expect(req.coalesceKey).toBe(`return-request:${req.payload.id}`);
  });

  it("finishForToday without a return visit queues no request", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
    await repo.finishForToday({ jobId: "j1", authorId: "u1", date: "04/12/2026", note: "", stages: [] });
    expect(ops.some((o) => o.kind === "side_effect" && o.effect === "return-request")).toBe(false);
  });

  describe("per-stage completion (22 Nov 2026)", () => {
    const sewerOnly = { completed: [{ id: "s1", name: "Sewer" }], closesJob: false, remainingNames: ["Stormwater"] };

    it("signOff for some stages: signature, then a stage note and the stages, and NO jobs update", async () => {
      const { outbox, ops } = captureOutbox();
      const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
      await repo.signOff({ jobId: "j1", uploadedBy: "u1", signerName: "Jo", localUri: "file:///s.png", signedOffDate: "22/11/2026", stages: sewerOnly });
      const [photo, note] = writes(ops);
      expect(writes(ops)).toHaveLength(2);
      expect(photo.table).toBe("job_photos");
      expect(note).toMatchObject({ table: "job_notes", dependsOn: photo.id });
      expect(note.payload).toEqual({
        job_id: "j1",
        author_id: "u1",
        source: "stage_complete",
        content: "Stage complete (22/11/2026): Sewer\nSigned off by customer Jo\nThe job stays open for the other stage: Stormwater.",
      });
      const [stage] = sides(ops);
      expect(sides(ops)).toHaveLength(1);
      expect(stage).toMatchObject({ effect: "stage-complete", coalesceKey: "stage-complete:s1", dependsOn: photo.id });
      expect(ops.some((o) => o.kind === "write" && o.table === "jobs")).toBe(false);
      expect(ops.some((o) => o.kind === "side_effect" && o.effect === "sync-calendar")).toBe(false);
    });

    it("signOff that closes the job also completes its stages, after the job update", async () => {
      const { outbox, ops } = captureOutbox();
      const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
      await repo.signOff({
        jobId: "j1",
        uploadedBy: "u1",
        signerName: "Jo",
        localUri: "file:///s.png",
        signedOffDate: "22/11/2026",
        stages: { completed: [{ id: "s1", name: "Sewer" }, { id: "s2", name: "Stormwater" }], closesJob: true, remainingNames: [] },
      });
      const [photo, jobUpdate] = writes(ops);
      expect(jobUpdate).toMatchObject({ table: "jobs", dependsOn: photo.id });
      expect(jobUpdate.payload.status).toBe("completed");
      const [cal, ...stageOps] = sides(ops);
      expect(cal.effect).toBe("sync-calendar");
      expect(stageOps.map((o) => o.coalesceKey)).toEqual(["stage-complete:s1", "stage-complete:s2"]);
      expect(stageOps.every((o) => o.dependsOn === jobUpdate.id)).toBe(true);
    });

    it("completeAsTechnician for some stages queues no jobs update", async () => {
      const { outbox, ops } = captureOutbox();
      const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
      await repo.completeAsTechnician({ jobId: "j1", technicianName: "Brodie", signedOffDate: "22/11/2026", stages: sewerOnly, authorId: "u1" });
      const [note] = writes(ops);
      expect(writes(ops)).toHaveLength(1);
      expect(note.table).toBe("job_notes");
      expect(note.payload.author_id).toBe("u1");
      expect(note.payload.content).toContain("Signed off by technician Brodie (customer not on site)");
      expect(sides(ops).map((o) => o.effect)).toEqual(["stage-complete"]);
    });

    it("completeAsTechnician that closes the job completes its one stage too", async () => {
      const { outbox, ops } = captureOutbox();
      const repo = new SignatureRepository(outbox, seqIds(), fixedTime());
      await repo.completeAsTechnician({
        jobId: "j1",
        technicianName: null,
        signedOffDate: "22/11/2026",
        stages: { completed: [{ id: "s1", name: "Sewer" }], closesJob: true, remainingNames: [] },
      });
      const [jobUpdate] = writes(ops);
      expect(jobUpdate.table).toBe("jobs");
      expect(sides(ops).map((o) => o.effect)).toEqual(["sync-calendar", "stage-complete"]);
    });
  });

  it("dayFinishNote works with no note and no stages", () => {
    expect(dayFinishNote({ date: "04/11/2026", note: " ", stagesCompleted: [] })).toBe("Finished for today (04/11/2026)");
  });
});

