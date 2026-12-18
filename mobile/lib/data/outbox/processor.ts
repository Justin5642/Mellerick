import type { Outbox } from "./outbox";
import { selectOrphanAttachments } from "./orphanAttachments";
import type { Operation, WriteOperation } from "./types";
import { isTransientFailure } from "./errors";
import type { SupabaseGateway, ApiBridge } from "../gateway";
import type { Connectivity } from "../net/connectivity";

// Drains the outbox when online. It is the ONLY code that performs mutating
// network calls — components enqueue, the processor replays. Replay is
// idempotent (upsert on the client id; deletes tolerate 404), so a retry after
// a flaky network can never duplicate a row. Failures are backed off, not
// dropped. Serialized (one drain at a time) so intra-device ordering holds.
export class Processor {
  private draining = false;
  /**
   * Set when drain() is called while a pass is already running.
   *
   * The short-circuit below keeps drains serialized, which is right — but it
   * also meant a mutation enqueued mid-pass got no drain of its own. flush()
   * returned immediately, notified its settled listeners anyway, and the write
   * waited for the next reconnect, app start or background-fetch slot (>=15
   * minutes, at the OS's discretion). Not a loss — screens merge pendingRowIds —
   * but the "kick a drain right after a mutation" guarantee in flush()'s own doc
   * comment did not hold.
   */
  private redrainRequested = false;

  /**
   * Bumped by stop(). A drain already inside its loop checks this at each await
   * boundary and abandons itself.
   *
   * HANDOVER.md:182-186 claims this already existed — "Fix, in syncEngine.ts:
   * stop() bumps a generation counter" — but both of those checks sit OUTSIDE
   * processor.drain(). They stop a NEW drain from starting and skip the
   * post-drain notify; they cannot abandon a pass that is already running.
   *
   * That matters because SqliteOutboxStore.open() returns a module-cached
   * promise, so a remount produces a SECOND Processor over the SAME store with
   * draining = false. Both loops then call reclaimInflight(), which is designed
   * to recover ops stranded by a crash — and each would reclaim the other's
   * in-flight work and dispatch it again.
   *
   * Queued work is durable on disk, so abandoning loses nothing: the next drain
   * picks it up.
   */
  private generation = 0;

  /**
   * Abandon any running drain and refuse new ones until the next drain() call.
   * Called on teardown, where the SQLite handles a running pass would use may be
   * about to be released — the "Cannot use shared object that was already
   * released" class this codebase has hit twice.
   */
  stop(): void {
    this.generation++;
    this.redrainRequested = false;
  }

  constructor(
    private outbox: Outbox,
    private gateway: SupabaseGateway,
    private api: ApiBridge,
    private connectivity: Connectivity
  ) {}

  // Process ready operations oldest-first until none remain (or offline).
  // Each failed op is backed off so it won't be re-selected in this pass,
  // guaranteeing termination.
  async drain(): Promise<void> {
    // A concurrent caller does not get its own pass — but it does get noticed,
    // so the running pass loops once more and picks up whatever it enqueued.
    if (this.draining) {
      this.redrainRequested = true;
      return;
    }
    this.draining = true;
    const generation = this.generation;
    try {
      do {
        this.redrainRequested = false;
        await this.drainOnce(generation);
        if (generation !== this.generation) return;
      } while (this.redrainRequested);
    } finally {
      this.draining = false;
    }
  }

  private async drainOnce(generation: number): Promise<void> {
    {
      if (!(await this.connectivity.isOnline())) return;
      // Recover any op stranded "inflight" by a crash mid-dispatch (drains are
      // serialized, so at this point an inflight op can only be a leftover).
      await this.outbox.reclaimInflight();
      // Operations queued before ownership existed become the signed-in user's.
      await this.outbox.adoptUnowned();
      // Surface dependents whose dependency died so they don't hang forever.
      await this.outbox.cascadeDeadDependencies();
      let op: Operation | undefined;
      while ((op = await this.outbox.nextReady())) {
        // Checked INSIDE the loop, which is the whole point. A stop() during a
        // long dispatch must not leave this pass writing through SQLite handles
        // that are being torn down, and must not leave it racing a second
        // Processor built over the same cached store.
        if (generation !== this.generation) return;
        await this.outbox.markInflight(op.id);
        // A side effect can be coalesced onto (its payload replaced by a newer
        // trigger) in the gap between nextReady reading it and markInflight —
        // both await. Sending the copy read before that gap and then marking
        // it done would drop the newer payload (e.g. a "Didn't make it" undo).
        // Once inflight it can't be coalesced onto any more, so re-read it now.
        // Writes are never coalesced, so they skip the extra read.
        if (op.kind === "side_effect") op = (await this.outbox.get(op.id)) ?? op;
        try {
          await this.dispatch(op);
          if (generation !== this.generation) return;
          await this.outbox.markDone(op.id);
        } catch (err) {
          if (generation !== this.generation) return;
          // A network/timeout/5xx failure is backed off without spending the
          // attempt budget — see outbox/errors.ts.
          await this.outbox.markFailed(op, err instanceof Error ? err.message : String(err), {
            transient: isTransientFailure(err),
          });
        }
      }
      if (generation !== this.generation) return;
      // Drop completed work nothing still needs. Without this the queue grows for
      // the life of the install, and nextReady() — which reads and parses the
      // WHOLE table, once per operation — turns a long-serving device's drain
      // into quadratic work. Pruning here is safe because the pass is over, so
      // nothing is mid-flight; and it never removes a row a queued dependent
      // still points at. Best-effort: a housekeeping failure must not fail the
      // drain, whose real job (getting the technician's work to the server) has
      // already succeeded by this point.
      try {
        await this.outbox.pruneCompleted();
        await this.reclaimOrphanAttachments();
      } catch (e) {
        if (__DEV__) console.warn("[outbox] prune failed (harmless, will retry next drain):", e);
      }
    }
  }

  /** When the next backed-off operation is due — see Outbox.msUntilNextRetry. */
  msUntilNextRetry(): Promise<number | null> {
    return this.outbox.msUntilNextRetry();
  }

  // Delete staged attachment files that no operation will ever upload: a file
  // written just before a crash that killed the enqueue, or one belonging to a
  // 'dead' operation. Both otherwise sit on the technician's phone forever, and
  // these are job photos and signature PNGs.
  //
  // The grace period in selectOrphanAttachments is what makes this safe: a file
  // is written before the operation referencing it is enqueued, so a sweep in
  // that window must not mistake a brand-new attachment for an orphan.
  private async reclaimOrphanAttachments(): Promise<void> {
    const [staged, referenced] = await Promise.all([
      this.gateway.listStagedAttachments(),
      this.outbox.referencedAttachmentUris(),
    ]);
    for (const uri of selectOrphanAttachments(staged, referenced, Date.now())) {
      await this.gateway.cleanupAttachment(uri); // never throws
    }
  }

  private async dispatch(op: Operation): Promise<void> {
    if (op.kind === "side_effect") {
      await this.api.callSideEffect(op.effect, op.payload);
      return;
    }
    await this.dispatchWrite(op);
  }

  private async dispatchWrite(op: WriteOperation): Promise<void> {
    // The payload field holding the Storage object key (photos: storage_path;
    // expenses: receipt_storage_path). Defaults preserve the photo behaviour.
    const pathField = op.attachmentPathField ?? "storage_path";
    // Attachment first: upload the local file, then write the metadata row, so
    // the row only ever references an object that exists in Storage.
    if (op.attachmentLocalPath) {
      const bucket = (op.payload.bucket as string) ?? "job-photos";
      const path = op.payload[pathField] as string;
      await this.gateway.uploadObject(bucket, path, op.attachmentLocalPath);
    }
    switch (op.op) {
      case "upload":
        // Upload-only: the object was already uploaded above; no metadata row is
        // written here (a server-side route writes it from the object later).
        break;
      case "insert":
        // rowId is the client-generated PK, and insertRow treats a duplicate key
        // as success — so a replay is "ensure this row exists", never an
        // overwrite of edits the server has made since (Q2).
        await this.gateway.insertRow(op.table, { id: op.rowId, ...stripInternal(op.payload) });
        break;
      case "update":
        await this.gateway.updateRow(op.table, op.rowId, stripInternal(op.payload));
        break;
      case "delete":
        // Remove the associated Storage object first (photos carry storage_path,
        // expenses carry receipt_storage_path), then the row — mirrors the web
        // delete order; both are idempotent.
        if (op.payload[pathField]) {
          const bucket = (op.payload.bucket as string) ?? "job-photos";
          await this.gateway.removeObject(bucket, op.payload[pathField] as string);
        }
        await this.gateway.deleteRow(op.table, op.rowId);
        break;
    }
    // The row is now durable server-side; drop the queued local attachment so the
    // outbox attachment dir doesn't grow without bound. Only reached on success —
    // a failure throws above and the file is kept for the retry. Never throws.
    if (op.attachmentLocalPath) {
      await this.gateway.cleanupAttachment(op.attachmentLocalPath);
    }
  }
}

// Drop the transport-only keys we stash in the payload for attachments.
function stripInternal(payload: Record<string, unknown>): Record<string, unknown> {
  const { bucket: _b, ...rest } = payload;
  void _b;
  return rest;
}
