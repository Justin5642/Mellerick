import { NonJobTimeRepository } from "./nonJobTime";
import { TimeEntriesRepository } from "./timeEntries";
import { createDataLayer } from "../createDataLayer";
import { InMemoryOutboxStore } from "../outbox/store";
import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { Operation, WriteOperation } from "../outbox/types";
import type { TimeSource } from "../time";

// Non-job time writes (0145 — a draft, not applied yet): outbox only, client
// UUIDs, no money; and the interlock — a job clock-on closes open non-job time
// at the same instant.

function seqIds(): IdGen {
  let n = 0;
  return { newId: () => `id-${++n}` };
}
const NOW = "2026-12-21T22:00:00.000Z";
const fixedTime = (): TimeSource => ({ nowMs: () => Date.parse(NOW), nowIso: () => NOW });

function captureOutbox(): { outbox: Outbox; ops: Operation[] } {
  const ops: Operation[] = [];
  const outbox = { enqueue: jest.fn(async (op: Operation) => void ops.push(op)) } as unknown as Outbox;
  return { outbox, ops };
}

const MONEY = /rate|cost|price|amount|total|wage|hourly|paid/i;

describe("NonJobTimeRepository", () => {
  it("clock on queues one insert with a client id; no money keys", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new NonJobTimeRepository(outbox, seqIds(), fixedTime());
    const open = await repo.clockOn({ staffId: "s1", code: "yard_loading" });
    expect(open).toEqual({ id: "id-1", code: "yard_loading", clockInIso: NOW });
    const w = ops[0] as WriteOperation;
    expect([w.table, w.op, w.aggregate, w.rowId]).toEqual(["non_job_time", "insert", "non_job_time", "id-1"]);
    expect(w.payload).toEqual({ staff_id: "s1", code: "yard_loading", clock_in: NOW });
    for (const k of Object.keys(w.payload)) expect(k).not.toMatch(MONEY);
  });

  it("never clocks on in the future, and trims notes", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new NonJobTimeRepository(outbox, seqIds(), fixedTime());
    await repo.clockOn({ staffId: "s1", code: "supplier_pickup", atIso: "2030-01-01T00:00:00Z", notes: "  Reece Epping  " });
    expect((ops[0] as WriteOperation).payload).toMatchObject({ clock_in: NOW, notes: "Reece Epping" });
  });

  it("clock off is an update of clock_out; over 24 hours is refused before queuing", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new NonJobTimeRepository(outbox, seqIds(), fixedTime());
    await repo.clockOff({ entryId: "n1", clockInIso: "2026-12-21T20:00:00Z" });
    expect(ops[0]).toMatchObject({ op: "update", rowId: "n1", payload: { clock_out: NOW } });
    await expect(repo.clockOff({ entryId: "n2", clockInIso: "2026-12-19T20:00:00Z" })).rejects.toThrow(/24 hours/);
    expect(ops).toHaveLength(1);
  });
});

describe("job clock-on closes non-job time", () => {
  it("the beforeClockIn hook runs with the clock-on's instant, before the insert", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new TimeEntriesRepository(outbox, seqIds(), fixedTime());
    const seen: string[] = [];
    repo.beforeClockIn = async (staffId, atIso) => void seen.push(`${staffId}@${atIso}:${ops.length}`);
    await repo.clockIn({ jobId: "j1", staffId: "s1" });
    expect(seen).toEqual([`s1@${NOW}:0`]);
  });

  it("a failing hook never stops the job clock-on", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new TimeEntriesRepository(outbox, seqIds(), fixedTime());
    repo.beforeClockIn = async () => {
      throw new Error("offline");
    };
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await repo.clockIn({ jobId: "j1", staffId: "s1" });
    warn.mockRestore();
    expect(ops.some((o) => o.kind === "write" && o.table === "time_entries")).toBe(true);
  });

  it("createDataLayer wires it: the open non-job entry is clocked off at the job's clock-on", async () => {
    const store = new InMemoryOutboxStore();
    const closed: string[] = [];
    const started = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const layer = createDataLayer({
      store,
      gateway: {} as never,
      api: {} as never,
      connectivity: { isOnline: async () => false, onOnline: () => () => {} },
      ids: seqIds(),
      findOpenNonJob: async () => ({ id: "n1", code: "yard_loading", clockInIso: started }),
      onNonJobClosed: (_s, id) => void closed.push(id),
    });
    await layer.timeEntries.clockIn({ jobId: "j1", staffId: "s1" });
    const ops = (await store.all()) as Operation[];
    const off = ops.find((o) => o.kind === "write" && o.table === "non_job_time") as WriteOperation;
    const on = ops.find((o) => o.kind === "write" && o.table === "time_entries") as WriteOperation;
    expect(closed).toEqual(["n1"]);
    expect(off).toMatchObject({ op: "update", rowId: "n1" });
    expect(off.payload.clock_out).toBe(on.payload.clock_in);
  });

  it("no open non-job entry → nothing extra queued", async () => {
    const store = new InMemoryOutboxStore();
    const layer = createDataLayer({
      store,
      gateway: {} as never,
      api: {} as never,
      connectivity: { isOnline: async () => false, onOnline: () => () => {} },
      ids: seqIds(),
      findOpenNonJob: async () => null,
    });
    await layer.timeEntries.clockIn({ jobId: "j1", staffId: "s1" });
    expect(((await store.all()) as Operation[]).some((o) => o.kind === "write" && o.table === "non_job_time")).toBe(false);
  });
});
