import { Outbox, backoffMs, MAX_ATTEMPTS, dependentsOf, type Clock } from "./outbox";
import { InMemoryOutboxStore } from "./store";
import type { WriteOperation } from "./types";

// Discard / Retry on the not-synced sheet (18 Dec 2026 outbox audit).
// A signature upload is refused; the job completion queued behind it dies with
// it. Discarding the signature then tapping "Retry all" used to run the
// completion as if the signature had landed — completed + ready_to_invoice with
// no signature.

function mockClock(start = 1_000_000): Clock & { advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function write(id: string, over: Partial<WriteOperation> = {}): WriteOperation {
  return {
    kind: "write", id, rowId: id, aggregate: "job", op: "insert", table: "job_photos",
    payload: {}, status: "pending", attempts: 0, nextAttemptAt: 0, createdAt: 0, ...over,
  };
}

async function signatureThenCompletion() {
  const clock = mockClock();
  const store = new InMemoryOutboxStore();
  const box = new Outbox(store, clock);
  await box.enqueue(write("sig", { createdAt: 1 }));
  await box.enqueue(write("complete", { createdAt: 2, op: "update", table: "jobs", rowId: "job-1", dependsOn: "sig" }));
  await box.enqueue(write("billing", { createdAt: 3, op: "update", table: "jobs", rowId: "job-1b", dependsOn: "complete" }));
  let op = await box.nextReady();
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await box.markFailed(op!, "refused");
    clock.advance(backoffMs(20) + 1);
    op = await box.nextReady();
  }
  await box.cascadeDeadDependencies();
  expect(await box.deadCount()).toBe(3);
  return { box, store };
}

describe("discarding a refused change", () => {
  it("closes the changes waiting on it, with a discarded reason", async () => {
    const { box, store } = await signatureThenCompletion();
    expect(await box.discardDead("sig")).toBe(true);
    const byId = new Map((await store.all()).map((o) => [o.id, o]));
    for (const id of ["sig", "complete", "billing"]) expect(byId.get(id)?.status).toBe("done");
    expect(byId.get("complete")?.error).toMatch(/^discarded/);
    expect(byId.get("billing")?.error).toMatch(/^discarded/);
    expect(await box.deadCount()).toBe(0);
  });

  it("Retry all after a discard does not run what waited on it", async () => {
    const { box } = await signatureThenCompletion();
    await box.discardDead("sig");
    await box.retryDead();
    expect(await box.nextReady()).toBeUndefined();
  });

  it("Retry all leaves alone a dependent of a change discarded before this fix", async () => {
    // A phone already in the bad state: the dependency was discarded alone.
    const { box, store } = await signatureThenCompletion();
    await store.update("sig", { status: "done", error: "discarded by user: refused" });
    await box.retryDead();
    expect(await box.nextReady()).toBeUndefined();
    const complete = (await store.all()).find((o) => o.id === "complete");
    expect(complete?.status).toBe("done");
    expect(complete?.error).toMatch(/^discarded/);
  });

  it("Retry all still revives a dead change whose dependency simply synced", async () => {
    const { box, store } = await signatureThenCompletion();
    await store.update("sig", { status: "done", error: null });
    await box.retryDead();
    expect((await box.nextReady())?.id).toBe("complete");
  });

  it("dependentsOf follows chains and ignores unrelated ops", async () => {
    const { store } = await signatureThenCompletion();
    await store.insert(write("other", { createdAt: 4 }));
    expect(dependentsOf("sig", await store.all()).map((o) => o.id)).toEqual(["complete", "billing"]);
    expect(dependentsOf("billing", await store.all())).toEqual([]);
  });
});
