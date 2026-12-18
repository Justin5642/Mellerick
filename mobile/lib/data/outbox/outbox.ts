import type { Operation, OpStatus, WriteOperation } from "./types";
import type { OutboxStore } from "./store";

export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };

// Exponential backoff for failed operations: 2^attempts seconds, capped at 5min.
export function backoffMs(attempts: number): number {
  return Math.min(2 ** attempts * 1000, 5 * 60 * 1000);
}

// After this many failed attempts a write is considered poison (permanent
// rejection / corrupt payload) and moved to a terminal "dead" state instead of
// retrying forever. ~8 attempts spans ~10 min of backoff before giving up.
export const MAX_ATTEMPTS = 8;

// How long a completed operation is kept before pruning. Long enough that
// support can still see what a device sent for a recent job, short enough that
// the queue stays small. See Outbox.pruneCompleted.
export const DEFAULT_PRUNE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// The largest wait backoffMs can ever schedule.
const MAX_BACKOFF_MS = backoffMs(Number.MAX_SAFE_INTEGER);

/**
 * True when a backed-off operation is due to run again.
 *
 * `nextAttemptAt` is an ABSOLUTE timestamp taken from the device clock, and that
 * clock is not trustworthy: a technician's phone corrects itself over a long
 * shift — NTP pulling a fast handset back, or a different timezone offset picked
 * up on the road. A backward jump would leave `nextAttemptAt` sitting far in the
 * future, stalling queued work for as long as the jump. Hours of recorded labour
 * would simply not reach payroll, with no error raised and a sync badge showing
 * nothing worse than "pending".
 *
 * No legitimate backoff can schedule further out than MAX_BACKOFF_MS, so a gap
 * larger than that is evidence the clock moved rather than that the wait is
 * real, and the operation is released. Within that window the backoff is
 * honoured normally, so a genuinely failing endpoint is not hammered.
 */
function isDue(nextAttemptAt: number, now: number): boolean {
  if (nextAttemptAt <= now) return true;
  return nextAttemptAt - now > MAX_BACKOFF_MS;
}

// The write-outbox queue. Owns enqueue (with side-effect coalescing) and the
// FIFO/dependency-aware selection of the next operation to process. It does NOT
// talk to the network — the processor drains it. Pure orchestration over an
// injected store + clock, so it's fully unit-testable.
export class Outbox {
  constructor(
    private store: OutboxStore,
    private clock: Clock = systemClock,
    /**
     * Told whenever an operation enters the terminal "dead" state, by any of the
     * three routes there (retries exhausted, repeated mid-dispatch crashes, a
     * dead dependency). A dead write is technician work that will not reach the
     * server until someone presses Retry; the badge shows it on the phone, and
     * this is how the office hears about it (lib/monitoring). Must not throw —
     * and if it does, the outbox carries on regardless.
     */
    private onDeadLetter?: (op: Operation, reason: string) => void,
    /**
     * Who is signed in right now (null when nobody is). New operations are
     * stamped with it, and only that user's operations are selected to run —
     * see WriteOperation.userId. Omitted (unit tests, previews) means no
     * ownership at all: every operation is eligible, as before this existed.
     */
    private owner?: () => string | null
  ) {}

  /**
   * True when `op` may run under the current session. An unowned operation
   * (queued before ownership existed, or while no user was known) is eligible
   * for whoever is signed in — adoptUnowned() then stamps it so it stays theirs.
   */
  private isOwned(op: Operation, current: string | null | undefined): boolean {
    if (current === undefined) return true; // no owner function: ownership off
    if (current === null) return false; // nobody signed in: nothing runs
    return op.userId == null || op.userId === current;
  }

  private currentOwner(): string | null | undefined {
    return this.owner ? this.owner() : undefined;
  }

  private changeListeners = new Set<() => void>();

  /**
   * Told after the queue gains work (enqueue) or dead work is re-queued
   * (retryDead). The sync badge refreshes its counts on this instead of
   * polling SQLite every few seconds forever; a drain's progress reaches it
   * through SyncEngine.onSettled. Returns an unsubscribe fn.
   */
  onChange(cb: () => void): () => void {
    this.changeListeners.add(cb);
    return () => {
      this.changeListeners.delete(cb);
    };
  }

  private notifyChange(): void {
    for (const cb of [...this.changeListeners]) {
      try {
        cb();
      } catch {
        // A status listener must never fail a write.
      }
    }
  }

  private notifyDead(op: Operation, reason: string): void {
    if (!this.onDeadLetter) return;
    try {
      this.onDeadLetter(op, reason);
    } catch {
      // Reporting is best-effort; the queue's own state is what matters.
    }
  }

  // Add an operation. Side-effects with an existing pending coalesceKey update
  // that op's payload instead of adding a duplicate (only the latest matters).
  async enqueue(op: Operation): Promise<void> {
    // Stamp the owner unless the caller already did (tests, and any future path
    // that queues on someone's behalf).
    const current = this.currentOwner();
    if (op.userId === undefined && current !== undefined) op = { ...op, userId: current };
    if (op.kind === "side_effect") {
      const existing = await this.store.findByCoalesceKey(op.coalesceKey);
      // Never coalesce onto ANOTHER user's queued side effect: its payload would
      // be replaced but it would still run under (and wait for) its own owner.
      if (existing && existing.kind === "side_effect" && (existing.userId ?? null) === (op.userId ?? null)) {
        // Latest trigger wins — adopt its payload AND its dependency, so a
        // billing-sync re-triggered by a clock-out waits for the clock-out's
        // write, not the stale clock-in write it first coalesced onto.
        await this.store.update(existing.id, {
          payload: op.payload,
          dependsOn: op.dependsOn ?? null,
          status: "pending",
          nextAttemptAt: this.clock.now(),
        });
        this.notifyChange();
        return;
      }
    }
    if (op.kind === "write" && (op.op === "delete" || op.op === "update") && !op.dependsOn) {
      // If the target row hasn't synced yet, a queued insert for it still exists.
      // Make the delete/update wait for that insert to COMPLETE — otherwise it can
      // run while the insert is merely backed off after a transient failure:
      //   • a delete's later insert-retry would resurrect the deleted row;
      //   • an update would hit ZERO rows (updateRow on a not-yet-existing id is a
      //     no-op, not an error, so it'd be marked done) and its change — e.g. a
      //     clock-out's hours — would be silently lost when the insert lands with
      //     only the original columns.
      // Only applied when the op has no author-set dependency (compound writes
      // already encode their own ordering); a plain edit-after-offline-create is
      // exactly the unguarded case this closes.
      const { table, rowId } = op;
      const all = await this.store.all();
      const pendingInsert = all.find((o) => {
        if (o.kind !== "write") return false;
        return o.op === "insert" && o.table === table && o.rowId === rowId && o.status !== "done";
      });
      if (pendingInsert) op = { ...op, dependsOn: pendingInsert.id };
    }
    await this.store.insert(op);
    this.notifyChange();
  }

  // Reset ops stranded in "inflight" by a crash/force-quit mid-dispatch back to
  // "pending" so they are retried. Safe because replay is idempotent (upsert on
  // client id, delete tolerates a missing row, upload is upsert). Called at the
  // start of each drain.
  async reclaimInflight(): Promise<void> {
    const all = await this.store.all();
    for (const o of all) {
      if (o.status === "inflight") {
        // Count the crash as an attempt. An op that strands "inflight" by hard-
        // crashing the runtime mid-dispatch (e.g. an OOM in uploadObject) would
        // otherwise reclaim→dispatch→crash→reclaim forever without ever accruing
        // attempts — never reaching the terminal "dead" state. Charging an attempt
        // makes a genuine poison-crash op dead-letter after MAX_ATTEMPTS instead.
        const attempts = o.attempts + 1;
        if (attempts >= MAX_ATTEMPTS) {
          await this.store.update(o.id, { status: "dead", attempts, error: "crashed repeatedly mid-dispatch" });
          this.notifyDead({ ...o, status: "dead", attempts }, "crashed repeatedly mid-dispatch");
        } else {
          await this.store.update(o.id, { status: "pending", attempts, nextAttemptAt: 0 });
        }
      }
    }
  }

  // If an op depends on one that has terminally failed ("dead"), it can never
  // become ready (nextReady only unblocks on a "done" dependency) — so it would
  // sit "pending" forever, invisible to the badges. Cascade "dead" through the
  // dependency chain so a stranded dependent is surfaced (deadCount) instead.
  async cascadeDeadDependencies(): Promise<void> {
    let changed = true;
    while (changed) {
      changed = false;
      const all = await this.store.all();
      const deadIds = new Set(all.filter((o) => o.status === "dead").map((o) => o.id));
      for (const o of all) {
        if ((o.status === "pending" || o.status === "failed") && o.dependsOn && deadIds.has(o.dependsOn)) {
          await this.store.update(o.id, { status: "dead", error: "dependency failed" });
          this.notifyDead({ ...o, status: "dead" }, "dependency failed");
          changed = true;
        }
      }
    }
  }

  // Manually retry every terminally-failed ("dead") op — resets it (and any dead
  // dependents) to pending with a fresh attempt budget. Triggered by the user
  // tapping the sync badge's Retry. The next drain picks them up.
  //
  // A DEAD WRITE THAT A NEWER WRITE HAS ALREADY OVERTAKEN IS NOT REVIVED.
  // nextReady's per-row FIFO deliberately does not block on dead ops, so while
  // op A (job -> in_progress) sat dead, op B (job -> completed) for the same row
  // ran and landed. Reviving A would replay it AFTER B and silently revert the
  // job to in_progress — the exact lost update the FIFO exists to prevent, now
  // triggered by the person pressing Retry. A is marked done instead, with the
  // reason kept in `error` so support can still see what happened; its
  // dependents are then free to run, in row order, like any other op.
  //
  // NOR IS ONE WAITING ON A CHANGE THE PERSON DISCARDED. A discarded op is
  // closed as "done" (discardDead), and nextReady treats a done dependency as
  // satisfied — so reviving its dependent would run, e.g., a job completion
  // whose signature upload was thrown away: the job goes completed and
  // ready-to-invoice with no signature. discardDead now closes dependents with
  // it; this catches any left from before that (or reached another way).
  async retryDead(): Promise<void> {
    const all = await this.store.all();
    const byId = new Map(all.map((o) => [o.id, o]));
    for (const o of all) {
      if (o.status !== "dead") continue;
      const discardedDependency = discardedAncestor(o, byId);
      if (discardedDependency) {
        await this.store.update(o.id, { status: "done", error: `discarded: waited on a change that was discarded (${discardedDependency})` });
        continue;
      }
      if (o.kind === "write" && supersededByNewerWrite(o, all)) {
        await this.store.update(o.id, { status: "done", error: "superseded: a newer write to this row already synced" });
        continue;
      }
      await this.store.update(o.id, { status: "pending", attempts: 0, transientFailures: 0, nextAttemptAt: 0, error: null });
    }
    this.notifyChange();
  }

  /**
   * Stamp every unowned, unfinished operation with the current user. Called at
   * the start of each drain, so operations queued by a build that predates
   * ownership are adopted by the first person to sign in after the upgrade —
   * the same person who would have replayed them before — instead of being
   * dropped or left runnable by whoever signs in later.
   */
  async adoptUnowned(): Promise<void> {
    const current = this.currentOwner();
    if (!current) return;
    const all = await this.store.all();
    for (const o of all) {
      if (o.userId == null && o.status !== "done") await this.store.update(o.id, { userId: current });
    }
  }

  /**
   * Operations `userId` would lose by signing out now: everything of theirs
   * (or unowned) that has not reached the server, dead ones included — a dead
   * write is still work that has not synced.
   */
  async unsyncedCountFor(userId: string): Promise<number> {
    const all = await this.store.all();
    return all.filter((o) => o.status !== "done" && (o.userId == null || o.userId === userId)).length;
  }

  /**
   * Remove every operation belonging to `userId` (and every unowned one), for a
   * sign-out the user has CONFIRMED. Other users' operations are left alone: one
   * person signing out must not destroy another's unsynced work. Returns how
   * many were removed.
   */
  async clearForOwner(userId: string): Promise<number> {
    const all = await this.store.all();
    let removed = 0;
    for (const o of all) {
      if (o.userId == null || o.userId === userId) {
        await this.store.remove(o.id);
        removed++;
      }
    }
    this.notifyChange();
    return removed;
  }

  /**
   * Milliseconds until the earliest backed-off operation of the current user
   * becomes due, or null when nothing is waiting on a backoff. The sync engine
   * schedules its next drain from this, so a write that failed while ONLINE is
   * retried on time rather than at the next reconnect or app launch.
   *
   * Only operations whose backoff is still running count. One that is already
   * due but was not run is blocked on a dependency or on its row's FIFO, and a
   * timer for it would fire immediately, forever. Clamped to MAX_BACKOFF_MS for
   * the same lying-clock reason as isDue.
   */
  async msUntilNextRetry(): Promise<number | null> {
    const now = this.clock.now();
    const current = this.currentOwner();
    const all = await this.store.all();
    let soonest: number | null = null;
    for (const o of all) {
      if (o.status !== "pending" && o.status !== "failed") continue;
      if (!this.isOwned(o, current)) continue;
      if (o.nextAttemptAt <= now) continue;
      const wait = Math.min(o.nextAttemptAt - now, MAX_BACKOFF_MS);
      if (soonest === null || wait < soonest) soonest = wait;
    }
    return soonest;
  }

  // Every operation, for read-only callers that need to reason over what is
  // still queued — the location-tracking gate looks for an offline clock-in the
  // server has not seen yet (lib/trackingGate.ts hasOpenWorkInOutbox).
  async snapshot(): Promise<Operation[]> {
    return this.store.all();
  }

  // Row ids of every write still outstanding (not done/dead). A screen merges
  // this with a server read so an optimistic row that hasn't synced yet is not
  // wiped by the reload.
  async pendingRowIds(): Promise<Set<string>> {
    const all = await this.store.all();
    return new Set(
      all
        .filter((o): o is WriteOperation => o.kind === "write" && o.status !== "done" && o.status !== "dead")
        .map((o) => o.rowId)
    );
  }

  // The id of the still-outstanding insert of `table`/`rowId`, if there is one.
  // A write that references a row created moments ago on this phone (a site for
  // a customer just added offline, a job at that site) sets this as its
  // dependsOn, so it cannot reach the server before its parent: the FIFO alone
  // does not guarantee that once the parent's insert has backed off after a
  // transient failure. A dead parent cascades to the dependent
  // (cascadeDeadDependencies), so neither is lost silently. Null once the
  // insert is done (or was never queued here) — nothing to wait for.
  async pendingInsertOpId(table: string, rowId: string): Promise<string | null> {
    const all = await this.store.all();
    const op = all.find((o) => o.kind === "write" && o.op === "insert" && o.table === table && o.rowId === rowId && o.status !== "done");
    return op ? op.id : null;
  }

  // The sync outcome for a specific row's write ops, so a screen can tell whether
  // a mutation was actually ACCEPTED by the server (not merely that we were
  // online). "failed" if any of the row's writes has failed/dead (the drain tried
  // and the server rejected it, or it's backing off) — the screen must not treat
  // it as persisted (e.g. don't navigate to its detail); "pending" if any is
  // still queued/inflight (offline, or a dependency not yet done); "settled" when
  // every write for the row is done (or there are none). "failed" wins over
  // "pending" so a partially-failed compound write is surfaced, not hidden.
  async writeStatus(rowId: string): Promise<"settled" | "pending" | "failed"> {
    const all = await this.store.all();
    const ops = all.filter((o): o is WriteOperation => o.kind === "write" && o.rowId === rowId);
    if (ops.some((o) => o.status === "failed" || o.status === "dead")) return "failed";
    if (ops.some((o) => o.status === "pending" || o.status === "inflight")) return "pending";
    return "settled";
  }

  // The oldest pending op that is ready to run: its backoff has elapsed and its
  // dependency (if any) has completed. Returns undefined if nothing is ready.
  async nextReady(): Promise<Operation | undefined> {
    const now = this.clock.now();
    const everything = await this.store.all();
    const doneIds = new Set(everything.filter((o) => o.status === "done").map((o) => o.id));
    // Another user's operations are invisible here — neither runnable nor
    // blocking. They wait, untouched, for their owner to sign back in.
    const current = this.currentOwner();
    const all = everything.filter((o) => this.isOwned(o, current));

    // PER-ROW FIFO — the fix for a lost update across a retry.
    //
    // Sorting by createdAt alone let a later op for the SAME ROW overtake an
    // earlier one that had failed and been backed off:
    //
    //   1. op A (job -> in_progress) fails on a blip, backs off
    //   2. op B (job -> completed) is due, dispatches, wins
    //   3. A's backoff elapses, A retries, and the row REVERTS to in_progress
    //
    // The technician marked the job finished and the app quietly un-finished it,
    // with both writes reporting success. Blocking a row behind its own oldest
    // outstanding op removes the overtake.
    //
    // Only "pending", "failed" and "inflight" block. "dead" deliberately does
    // NOT: a dead op will never run again, so blocking on it would freeze that
    // row's queue forever — trading a lost update for a lost everything.
    // KEYED ON THE OP ID, NOT THE TIMESTAMP VALUE.
    //
    // This map used to hold `createdAt`, and the filter below compared
    // `oldestOutstandingByRow.get(rowId) === o.createdAt`. Two outstanding
    // writes for the same row created in the SAME MILLISECOND both satisfy that
    // — a double-tap, or two repository calls in one tick — so both were
    // released and the overtake protection this block exists to provide was
    // void for exactly the case most likely to produce one.
    //
    // The id is unique by construction, so only one op can ever match.
    const oldestOutstandingByRow = new Map<string, { id: string; createdAt: number }>();
    for (const o of all) {
      if (o.kind !== "write") continue;
      if (o.status !== "pending" && o.status !== "failed" && o.status !== "inflight") continue;
      const seen = oldestOutstandingByRow.get(o.rowId);
      // Ties broken by id so the choice is deterministic rather than dependent
      // on the store's iteration order.
      if (seen === undefined || o.createdAt < seen.createdAt || (o.createdAt === seen.createdAt && o.id < seen.id)) {
        oldestOutstandingByRow.set(o.rowId, { id: o.id, createdAt: o.createdAt });
      }
    }

    const ready = all
      .filter((o) => o.status === "pending" || o.status === "failed")
      .filter((o) => isDue(o.nextAttemptAt, now))
      .filter((o) => !o.dependsOn || doneIds.has(o.dependsOn))
      // Side effects are coalesced by key and carry no row, so they are exempt.
      .filter((o) => o.kind !== "write" || oldestOutstandingByRow.get(o.rowId)?.id === o.id)
      .sort((a, b) => a.createdAt - b.createdAt);
    return ready[0];
  }

  /** One operation by id, as stored now. */
  async get(id: string): Promise<Operation | undefined> {
    return (await this.store.all()).find((o) => o.id === id);
  }

  async markInflight(id: string): Promise<void> {
    await this.store.update(id, { status: "inflight" });
  }

  async markDone(id: string): Promise<void> {
    await this.store.update(id, { status: "done", error: null });
  }

  // Record a failure and schedule the next attempt with exponential backoff.
  // Past MAX_ATTEMPTS the op is parked in the terminal "dead" state rather than
  // retried forever.
  //
  // A TRANSIENT failure (outbox/errors.ts — no signal, a timeout, a 5xx) is
  // backed off the same way but never charged an attempt and never goes dead:
  // it says nothing about whether the write is good, and a long dead zone must
  // not dead-letter perfectly valid work.
  async markFailed(op: Operation, error: string, opts: { transient?: boolean } = {}): Promise<void> {
    if (opts.transient) {
      const transientFailures = (op.transientFailures ?? 0) + 1;
      await this.store.update(op.id, {
        status: "failed",
        transientFailures,
        nextAttemptAt: this.clock.now() + backoffMs(op.attempts + transientFailures),
        error,
      });
      return;
    }
    const attempts = op.attempts + 1;
    const status: OpStatus = attempts >= MAX_ATTEMPTS ? "dead" : "failed";
    await this.store.update(op.id, {
      status,
      attempts,
      nextAttemptAt: this.clock.now() + backoffMs(attempts),
      error,
    });
    if (status === "dead") this.notifyDead({ ...op, status, attempts }, error);
  }

  /**
   * Delete completed operations that nothing still needs, and report how many
   * went.
   *
   * Nothing previously removed them, so the queue grew for the life of the
   * install. That is not just untidy: `nextReady()` calls `store.all()`, which
   * SELECTs the whole table and JSON.parses every row, and it runs in a loop
   * inside `drain()`. Unbounded, a technician's phone does work quadratic in the
   * number of operations it has EVER performed, and holds all of them in memory.
   * A device doing ~50 writes a day passes 18,000 rows inside a year.
   *
   * Two rules make this safe:
   *
   *  - Only `done` operations are eligible. `pending`, `failed` and `inflight`
   *    are live work; `dead` is retained deliberately so `retryDead()` can still
   *    revive it and so the failure stays visible.
   *  - A `done` operation is kept while any non-terminal operation still names it
   *    in `dependsOn`. `nextReady()` unblocks a dependent by finding its
   *    dependency among the done ids, so pruning one early would strand that
   *    dependent as permanently un-runnable — the single way this could lose a
   *    technician's work.
   *
   * The retention window keeps recent history so support can see what a device
   * actually sent. It is measured on the device clock, which can move backwards
   * (see `isDue`) — here that is harmless, since the only effect is pruning later
   * than intended.
   */
  async pruneCompleted(retainMs: number = DEFAULT_PRUNE_RETENTION_MS): Promise<number> {
    const all = await this.store.all();
    // DEAD OPS COUNT AS LIVE HERE. Excluding them looked safe — a dead op is not
    // going to run — but retryDead() resets one to `pending` WITHOUT clearing
    // dependsOn, and nextReady only unblocks a dependent by finding its
    // dependency among the DONE ids. Prune that row and the revived op can never
    // become ready: it sits "pending" forever, and the badge shows nothing worse
    // than a queued write.
    //
    // Concrete path: an admin approves a job offline. createInvoice enqueues the
    // invoice insert (P) and, gated on it, the jobs update (J). P lands. J is
    // rejected MAX_ATTEMPTS times and goes dead. Seven days pass and a drain
    // prunes P. The user taps Retry — and the job is never marked approved.
    const stillNeeded = new Set(
      all
        .filter((o) => o.status !== "done")
        .map((o) => o.dependsOn)
        .filter((id): id is string => Boolean(id))
    );
    // A done write to a row that also has a DEAD write is the evidence
    // retryDead uses to refuse reviving that dead write over it (see
    // supersededByNewerWrite). Pruning it would erase the evidence and let a
    // Retry pressed eight days later revert the row.
    const rowsWithDeadWrites = new Set(
      all.filter((o): o is WriteOperation => o.kind === "write" && o.status === "dead").map((o) => `${o.table}:${o.rowId}`)
    );
    const cutoff = this.clock.now() - retainMs;
    let removed = 0;
    for (const o of all) {
      if (o.status !== "done") continue;
      if (stillNeeded.has(o.id)) continue;
      if (o.kind === "write" && rowsWithDeadWrites.has(`${o.table}:${o.rowId}`)) continue;
      if (o.createdAt > cutoff) continue;
      await this.store.remove(o.id);
      removed++;
    }
    return removed;
  }

  /**
   * Local attachment paths that some operation still expects to upload.
   *
   * Anything staged on disk and absent from this set is unreachable — nothing
   * will ever read it. Includes 'dead' operations, whose files must survive so
   * retryDead() can still upload them.
   */
  async referencedAttachmentUris(): Promise<Set<string>> {
    const all = await this.store.all();
    return new Set(
      all
        .filter((o) => o.status !== "done")
        // A write's attachment, or a side effect that sends a staged file
        // itself (backflow-report's photoKey).
        .map((o) => (o.kind === "write" ? o.attachmentLocalPath : o.payload.photoKey))
        .filter((p): p is string => typeof p === "string" && p.length > 0)
    );
  }

  // The badge counts below are for the SIGNED-IN user only. They used to count
  // every operation on the phone, so on a shared phone the next person saw the
  // previous person's unsynced items as their own "N pending" — work they could
  // neither see nor retry, since only the owner's operations run (isOwned).
  // With ownership off (no owner function: tests, previews) they count all, as
  // before. The outbox is small (it drains as it goes), so filtering a full read
  // is cheaper than a second indexed query path.
  private async countOwned(statuses: OpStatus[]): Promise<number> {
    const current = this.currentOwner();
    if (current === undefined) {
      const counts = await Promise.all(statuses.map((s) => this.store.countByStatus(s)));
      return counts.reduce((a, b) => a + b, 0);
    }
    const all = await this.store.all();
    return all.filter((o) => statuses.includes(o.status) && this.isOwned(o, current)).length;
  }

  async pendingCount(): Promise<number> {
    return this.countOwned(["pending", "failed", "inflight"]);
  }

  async failedCount(): Promise<number> {
    return this.countOwned(["failed"]);
  }

  // Terminally-failed writes that gave up retrying — surfaced as needs-attention.
  async deadCount(): Promise<number> {
    return this.countOwned(["dead"]);
  }

  /**
   * The terminally-failed operations the "not synced" sheet lists, oldest
   * first — same ownership rule as deadCount(), so the list and the pill's
   * number always agree.
   */
  async deadOperations(): Promise<Operation[]> {
    const current = this.currentOwner();
    const all = await this.store.all();
    return all
      .filter((o) => o.status === "dead" && (current === undefined || this.isOwned(o, current)))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * The person chose to give up on one refused change. It is NOT erased: it is
   * closed as done with the reason kept ("discarded: …"), so support can still
   * see what was dropped, and pruneCompleted() tidies it (and any photo file it
   * held) on its normal schedule.
   *
   * Operations waiting on it (dead with "dependency failed", directly or
   * through a chain) are closed WITH it: they were only ever meant to run after
   * it. Leaving them dead let "Retry all" run them as if it had landed — a job
   * completion without its discarded signature, a job marked approved without
   * its discarded invoice. The sheet's confirm names how many go with it
   * (`dependentsOf`).
   */
  async discardDead(id: string): Promise<boolean> {
    const all = await this.store.all();
    const op = all.find((o) => o.id === id);
    if (!op || op.status !== "dead") return false;
    await this.store.update(id, { status: "done", error: `discarded by user: ${op.error ?? "no reason recorded"}` });
    for (const dep of dependentsOf(id, all)) {
      if (dep.status === "done") continue;
      await this.store.update(dep.id, { status: "done", error: `discarded: waited on a change that was discarded (${id})` });
    }
    this.notifyChange();
    return true;
  }
}

export type { OpStatus };

/**
 * Every op that waits on `id`, directly or through a chain of dependsOn.
 * Used by discardDead (they go with it) and by the not-synced sheet's confirm.
 */
export function dependentsOf(id: string, all: Operation[]): Operation[] {
  const out: Operation[] = [];
  const seen = new Set([id]);
  let frontier = [id];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const o of all) {
      if (o.dependsOn && frontier.includes(o.dependsOn) && !seen.has(o.id)) {
        seen.add(o.id);
        out.push(o);
        next.push(o.id);
      }
    }
    frontier = next;
  }
  return out;
}

// The id of the nearest op up `o`'s dependency chain that the person
// discarded (closed "done" with a "discarded" reason), or null.
function discardedAncestor(o: Operation, byId: Map<string, Operation>): string | null {
  const seen = new Set<string>();
  let cur = o.dependsOn ? byId.get(o.dependsOn) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.status === "done" && (cur.error ?? "").startsWith("discarded")) return cur.id;
    cur = cur.dependsOn ? byId.get(cur.dependsOn) : undefined;
  }
  return null;
}

// True when a later write to the same row has already reached the server — so
// replaying `op` now would overwrite it with older data. See retryDead.
function supersededByNewerWrite(op: WriteOperation, all: Operation[]): boolean {
  return all.some(
    (o) =>
      o.kind === "write" &&
      o.id !== op.id &&
      o.status === "done" &&
      o.table === op.table &&
      o.rowId === op.rowId &&
      (o.createdAt > op.createdAt || (o.createdAt === op.createdAt && o.id > op.id))
  );
}
