import { ExtraWorkRepository } from "./extraWork";
import { TimeEntriesRepository, type TimeSource } from "./timeEntries";
import { JobPhotosRepository } from "./jobPhotos";
import { Outbox } from "../outbox/outbox";
import { InMemoryOutboxStore } from "../outbox/store";
import type { IdGen } from "../ids";
import type { SideEffectOperation, WriteOperation } from "../outbox/types";
import { withoutMissingOptionalColumns } from "../optionalColumns";

// Extra work (0144, draft): every step through the outbox, in the right order.

function seqIds(prefix = "id"): IdGen {
  let n = 0;
  return { newId: () => `${prefix}-${++n}` };
}
const at = (iso: string, ms = 1_000): TimeSource => ({ nowMs: () => ms, nowIso: () => iso });

function setup(iso = "2026-12-20T03:00:00.000Z") {
  const outbox = new Outbox(new InMemoryOutboxStore(), { now: () => 0 } as never);
  const ids = seqIds();
  const time = at(iso);
  const timeEntries = new TimeEntriesRepository(outbox, ids, time);
  const repo = new ExtraWorkRepository(outbox, ids, timeEntries, time);
  const photos = new JobPhotosRepository(outbox, ids, time);
  const all = async () => outbox.snapshot();
  const writes = async (table?: string) => (await all()).filter((o): o is WriteOperation => o.kind === "write" && (!table || o.table === table));
  return { outbox, repo, photos, all, writes };
}

describe("ExtraWorkRepository — the entry", () => {
  it("queues the insert with the crew's fields only, then updates that wait for it", async () => {
    const { repo, writes } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1", status: "waiting_ok", note: "  Broken pipe  " });
    await repo.update("ew1", { note: "Broken pipe under slab", status: "sent" });
    const [ins, upd] = await writes("extra_work_entries");
    expect(ins).toMatchObject({ id: insertOp, op: "insert", rowId: "ew1", aggregate: "extra_work_entry", payload: { job_id: "j1", raised_by: "u1", status: "waiting_ok", note: "Broken pipe" } });
    expect(Object.keys(ins.payload)).not.toEqual(expect.arrayContaining(["outcome", "ok_answered_by", "variation_id"]));
    // The outbox makes an update wait for a still-queued insert of the same row.
    expect(upd).toMatchObject({ op: "update", rowId: "ew1", dependsOn: insertOp, payload: { note: "Broken pipe under slab", status: "sent" } });
  });

  it("deletes a draft", async () => {
    const { repo, writes } = setup();
    await repo.remove("ew1");
    expect((await writes("extra_work_entries"))[0]).toMatchObject({ op: "delete", rowId: "ew1" });
  });

  it("pendingInsert is the insert's op while queued, and null once synced (nothing to wait for)", async () => {
    const { repo, outbox } = setup();
    const op = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    expect(await repo.pendingInsert("ew1")).toBe(op);
    await outbox.markDone(op);
    expect(await repo.pendingInsert("ew1")).toBeNull();
  });
});

describe("ExtraWorkRepository — materials and the docket", () => {
  it("a material waits for the entry's insert and carries job_id for the local view", async () => {
    const { repo, writes } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    await repo.addMaterial({ entryId: "ew1", jobId: "j1", optionId: "opt1", name: " PVC pipe ", quantity: 3, unit: "m" });
    const [m] = await writes("extra_work_materials");
    expect(m).toMatchObject({ op: "insert", dependsOn: insertOp, payload: { entry_id: "ew1", job_id: "j1", option_id: "opt1", name: "PVC pipe", quantity: 3, unit: "m" } });
    expect(m.payload).not.toHaveProperty("docket_photo_path");
  });

  it("a docket photo is ONE side effect (never a job photo), keyed by the staged file, waiting for the entry", async () => {
    const { repo, all, outbox } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    const { materialId } = await repo.queueDocket({ jobId: "j1", entryId: "ew1", photoLocalPath: "file:///docs/outbox-attachments/d1.jpg" });
    const ops = await all();
    const docket = ops.find((o): o is SideEffectOperation => o.kind === "side_effect" && o.effect === "extra-work-docket");
    expect(docket).toMatchObject({ dependsOn: insertOp, payload: { jobId: "j1", entryId: "ew1", materialId, photoKey: "d1.jpg" } });
    expect(ops.some((o) => o.kind === "write" && o.table === "job_photos")).toBe(false);
    // The staged photo survives the orphan sweep until the docket has gone.
    expect([...(await outbox.referencedAttachmentUris())]).toEqual(["d1.jpg"]);
  });

  it("an extra work photo is a job photo tagged with the entry and waits for its insert", async () => {
    const { repo, photos, writes } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    await photos.add({ jobId: "j1", uploadedBy: "u1", photoType: "before", localUri: "file:///x.jpg", extraWorkId: "ew1", dependsOn: insertOp });
    const [p] = await writes("job_photos");
    expect(p).toMatchObject({ dependsOn: insertOp, payload: { photo_type: "before", extra_work_id: "ew1" } });
  });
});

describe("ExtraWorkRepository — Start / Finish take the time out of the job clock", () => {
  const open = { id: "te1", clockInIso: "2026-12-20T01:00:00.000Z", costCenterId: "cc-sewer", extraWorkId: null };

  it("Start while clocked on: clock off then on at the same instant, tagged, after the entry's insert", async () => {
    const { repo, writes } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    const { plan, memory } = await repo.start({ entryId: "ew1", jobId: "j1", staffId: "u1", open });
    expect(plan).toMatchObject({ kind: "switch", atIso: "2026-12-20T03:00:00.000Z" });
    const [off, on] = await writes("time_entries");
    expect(off).toMatchObject({ op: "update", rowId: "te1", dependsOn: insertOp, payload: { clock_out: "2026-12-20T03:00:00.000Z", hours: 2 } });
    expect(on).toMatchObject({
      op: "insert",
      dependsOn: off.id,
      payload: { clock_in: "2026-12-20T03:00:00.000Z", cost_center_id: "cc-sewer", extra_work_id: "ew1" },
    });
    expect(memory).toEqual({ timeEntryId: on.rowId, wasClockedOn: true, costCenterId: "cc-sewer" });
    const started = (await writes("extra_work_entries")).find((w) => w.op === "update");
    expect(started?.payload).toEqual({ started_at: "2026-12-20T03:00:00.000Z" });
  });

  it("Start while not clocked on: clock on, tagged, waiting for the entry", async () => {
    const { repo, writes } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    const { memory } = await repo.start({ entryId: "ew1", jobId: "j1", staffId: "u1", open: null });
    const [on] = await writes("time_entries");
    expect(on).toMatchObject({ op: "insert", dependsOn: insertOp, payload: { extra_work_id: "ew1", cost_center_id: null } });
    expect(memory?.wasClockedOn).toBe(false);
  });

  it("Start on an entry already synced waits for nothing extra", async () => {
    const { repo, writes, outbox } = setup();
    const insertOp = await repo.create({ id: "ew1", jobId: "j1", raisedBy: "u1" });
    await outbox.markDone(insertOp);
    await repo.start({ entryId: "ew1", jobId: "j1", staffId: "u1", open });
    const [off] = await writes("time_entries");
    expect(off.dependsOn).toBeUndefined();
  });

  it("Finish switches back to the stage they were on before", async () => {
    const { repo, writes } = setup("2026-12-20T04:30:00.000Z");
    const plan = await repo.finish({
      entryId: "ew1",
      jobId: "j1",
      staffId: "u1",
      open: { id: "te2", clockInIso: "2026-12-20T03:00:00.000Z", costCenterId: "cc-sewer", extraWorkId: "ew1" },
      memory: { timeEntryId: "te2", wasClockedOn: true, costCenterId: "cc-sewer" },
    });
    expect(plan.kind).toBe("switch-back");
    const [off, on] = await writes("time_entries");
    expect(off).toMatchObject({ rowId: "te2", payload: { clock_out: "2026-12-20T04:30:00.000Z", hours: 1.5 } });
    expect(on).toMatchObject({ dependsOn: off.id, payload: { cost_center_id: "cc-sewer", clock_in: "2026-12-20T04:30:00.000Z" } });
    expect(on.payload).not.toHaveProperty("extra_work_id");
    expect((await writes("extra_work_entries"))[0].payload).toEqual({ finished_at: "2026-12-20T04:30:00.000Z" });
  });

  it("Finish just clocks off when they weren't clocked on before Start", async () => {
    const { repo, writes } = setup("2026-12-20T04:00:00.000Z");
    await repo.finish({
      entryId: "ew1",
      jobId: "j1",
      staffId: "u1",
      open: { id: "te2", clockInIso: "2026-12-20T03:00:00.000Z", costCenterId: null, extraWorkId: "ew1" },
      memory: { timeEntryId: "te2", wasClockedOn: false, costCenterId: null },
    });
    const tes = await writes("time_entries");
    expect(tes).toHaveLength(1);
    expect(tes[0]).toMatchObject({ op: "update", rowId: "te2" });
  });

  it("Finish leaves the clock alone once they've clocked off (only the finish time is recorded)", async () => {
    const { repo, writes } = setup();
    const plan = await repo.finish({ entryId: "ew1", jobId: "j1", staffId: "u1", open: null, memory: null });
    expect(plan.kind).toBe("none");
    expect(await writes("time_entries")).toHaveLength(0);
    expect((await writes("extra_work_entries"))[0].payload).toHaveProperty("finished_at");
  });
});

describe("a database without 0144", () => {
  it("drops extra_work_id from a queued photo or clock-on (they land as ordinary ones)", () => {
    const err = { code: "PGRST204", message: "Could not find the 'extra_work_id' column of 'time_entries' in the schema cache" };
    expect(withoutMissingOptionalColumns("time_entries", { job_id: "j", extra_work_id: "e" }, err)).toEqual({ job_id: "j" });
    expect(withoutMissingOptionalColumns("job_photos", { job_id: "j", extra_work_id: "e" }, { ...err, message: err.message.replace("time_entries", "job_photos") })).toEqual({ job_id: "j" });
  });

  it("never drops a write to the new tables — it is refused and reported", () => {
    const err = { code: "PGRST205", message: "Could not find the table 'public.extra_work_entries'" };
    expect(withoutMissingOptionalColumns("extra_work_entries", { job_id: "j", status: "draft" }, err)).toBeNull();
  });
});
