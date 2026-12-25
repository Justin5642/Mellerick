import { mergeExtraWork, mergeMaterials, mergePhotos, openClockWithQueue, type ExtraWorkRow } from "./extraWorkQueue";
import { extraWorkFinishProblem, EXTRA_WORK_UNSENT } from "./extraWork";
import type { Operation, OpStatus } from "./data/outbox/types";

let n = 0;
function write(table: string, op: "insert" | "update" | "delete", rowId: string, payload: Record<string, unknown>, status: OpStatus = "pending", extra: Record<string, unknown> = {}): Operation {
  n += 1;
  return { kind: "write", id: `op${n}`, rowId, aggregate: "extra_work_entry", op, table, payload, status, attempts: 0, nextAttemptAt: 0, createdAt: n * 1000, ...extra } as Operation;
}
const row = (over: Partial<ExtraWorkRow> = {}): ExtraWorkRow => ({
  id: "ew1",
  job_id: "j1",
  raised_by: "u1",
  status: "draft",
  note: "Pipe",
  started_at: null,
  finished_at: null,
  open_reason: null,
  ok_requested_at: null,
  ok_answered_at: null,
  ok_reply_note: null,
  sent_at: null,
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: null,
  ...over,
});

describe("mergeExtraWork", () => {
  it("shows a queued entry at once, marked waiting", () => {
    const [e] = mergeExtraWork([], [write("extra_work_entries", "insert", "ew9", { job_id: "j1", raised_by: "u1", status: "draft", note: "Rock" })], "j1");
    expect(e).toMatchObject({ id: "ew9", note: "Rock", status: "draft", raised_by: "u1", queued: "waiting" });
  });
  it("lays queued changes over the server row, and a refused one shows as failed", () => {
    const [e] = mergeExtraWork([row()], [write("extra_work_entries", "update", "ew1", { status: "sent" }, "dead")], "j1");
    expect(e).toMatchObject({ status: "sent", queued: "failed" });
  });
  it("ignores done ops and other jobs, hides queued deletes", () => {
    expect(mergeExtraWork([row()], [write("extra_work_entries", "update", "ew1", { status: "sent" }, "done")], "j1")[0].status).toBe("draft");
    expect(mergeExtraWork([], [write("extra_work_entries", "insert", "ew9", { job_id: "j2" })], "j1")).toEqual([]);
    expect(mergeExtraWork([row()], [write("extra_work_entries", "delete", "ew1", {})], "j1")).toEqual([]);
  });
});

describe("the finish check over server + queued entries", () => {
  it("blocks while the person's own entry is unsent, including one only queued", () => {
    expect(extraWorkFinishProblem(mergeExtraWork([row()], [], "j1"), "j1", "u1")).toBe(EXTRA_WORK_UNSENT);
    const queued = mergeExtraWork([], [write("extra_work_entries", "insert", "ew9", { job_id: "j1", raised_by: "u1", status: "draft" })], "j1");
    expect(extraWorkFinishProblem(queued, "j1", "u1")).toBe(EXTRA_WORK_UNSENT);
  });
  it("lets them finish once it is sent (even still queued), or when it's someone else's", () => {
    const sent = mergeExtraWork([row()], [write("extra_work_entries", "update", "ew1", { status: "sent" })], "j1");
    expect(extraWorkFinishProblem(sent, "j1", "u1")).toBeNull();
    expect(extraWorkFinishProblem(mergeExtraWork([row({ raised_by: "u2" })], [], "j1"), "j1", "u1")).toBeNull();
    expect(extraWorkFinishProblem(mergeExtraWork([row({ status: "waiting_ok" })], [], "j1"), "j1", "u1")).toBeNull();
  });
  it("an OK given but not yet sent still blocks", () => {
    expect(extraWorkFinishProblem(mergeExtraWork([row({ status: "ok_given" })], [], "j1"), "j1", "u1")).toBe(EXTRA_WORK_UNSENT);
  });
});

describe("materials, dockets and photos", () => {
  it("shows queued materials and a docket still sending", () => {
    const ops: Operation[] = [
      write("extra_work_materials", "insert", "m1", { entry_id: "ew1", job_id: "j1", name: "PVC pipe", quantity: 3, unit: "m" }),
      { kind: "side_effect", id: "se1", effect: "extra-work-docket", coalesceKey: "k", payload: { jobId: "j1", entryId: "ew1", materialId: "m2", photoKey: "d.jpg" }, dependsOn: null, status: "pending", attempts: 0, nextAttemptAt: 0, createdAt: 99_999 } as Operation,
    ];
    const ms = mergeMaterials([], ops, "j1");
    expect(ms.map((m) => [m.id, m.docket, m.queued])).toEqual([
      ["m1", false, "waiting"],
      ["m2", true, "waiting"],
    ]);
  });
  it("a synced docket row (no quantity) reads as a docket", () => {
    const [m] = mergeMaterials([{ id: "m2", entry_id: "ew1", job_id: "j1", option_id: null, name: "Docket photo", quantity: null, unit: null, created_by: null, created_at: "2026-12-20T00:00:00Z" }], [], "j1");
    expect(m).toMatchObject({ docket: true, queued: null });
  });
  it("shows queued extra work photos with their local file", () => {
    const [p] = mergePhotos([], [write("job_photos", "insert", "p1", { job_id: "j1", extra_work_id: "ew1", photo_type: "before" }, "pending", { attachmentLocalPath: "file:///a.jpg" })], "j1");
    expect(p).toEqual({ id: "p1", extraWorkId: "ew1", photoType: "before", localUri: "file:///a.jpg", queued: "waiting" });
    expect(mergePhotos([], [write("job_photos", "insert", "p2", { job_id: "j1", photo_type: "general" })], "j1")).toEqual([]);
  });
});

describe("openClockWithQueue", () => {
  const server = { id: "te1", clockInIso: "2026-12-20T01:00:00.000Z", costCenterId: "cc1", extraWorkId: null };
  it("a clock-on queued offline is the open entry", () => {
    const ops = [write("time_entries", "insert", "te2", { job_id: "j1", staff_id: "u1", clock_in: "2026-12-20T02:00:00.000Z", cost_center_id: "cc2", extra_work_id: "ew1" })];
    expect(openClockWithQueue(null, ops, "j1", "u1")).toEqual({ id: "te2", clockInIso: "2026-12-20T02:00:00.000Z", costCenterId: "cc2", extraWorkId: "ew1" });
  });
  it("a queued clock-off closes the server's open entry", () => {
    expect(openClockWithQueue(server, [write("time_entries", "update", "te1", { clock_out: "2026-12-20T02:00:00.000Z" })], "j1", "u1")).toBeNull();
  });
  it("ignores other jobs, other people, travel and refused writes", () => {
    const ops = [
      write("time_entries", "insert", "a", { job_id: "j2", staff_id: "u1", clock_in: "2026-12-20T05:00:00.000Z" }),
      write("time_entries", "insert", "b", { job_id: "j1", staff_id: "u2", clock_in: "2026-12-20T05:00:00.000Z" }),
      write("time_entries", "insert", "c", { job_id: "j1", staff_id: "u1", entry_type: "travel", clock_in: "2026-12-20T05:00:00.000Z" }),
      write("time_entries", "insert", "d", { job_id: "j1", staff_id: "u1", clock_in: "2026-12-20T05:00:00.000Z" }, "dead"),
    ];
    expect(openClockWithQueue(server, ops, "j1", "u1")).toEqual(server);
  });
});
