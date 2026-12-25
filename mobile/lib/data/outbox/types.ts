// The durable write-outbox model. Every mutation the app makes while it may be
// offline becomes an Operation persisted to SQLite and replayed (idempotently)
// by the processor when connectivity returns. This is the offline backbone of
// the `supabase-outbox` DataSource; a future PowerSync DataSource would replace
// it behind the same repository interfaces.

export type Aggregate =
  | "time_entry"
  | "job_photo"
  | "job"
  | "job_note"
  | "job_stage_note"
  | "job_variation"
  | "backflow_device"
  | "backflow_test"
  | "invoice"
  | "quote"
  | "pricing_item"
  | "customer"
  | "site"
  | "inventory"
  | "equipment"
  | "equipment_expense"
  | "equipment_usage"
  | "variation_type"
  | "cost_center_template"
  | "job_item"
  | "job_expense"
  // job_bookings (0079 yet): plain id-keyed rows, so
  // the ordinary insert / update / delete replay applies unchanged.
  | "job_booking"
  // Extra work (0144, draft): the crew's entries and the materials they used.
  | "extra_work_entry"
  | "extra_work_material";

// "upload" uploads the attachment to Storage and writes NO metadata row — used
// when a server-side route (not the client) later writes the row from the object
// (e.g. voice-report transcription).
export type WriteOp = "insert" | "update" | "delete" | "upload";

// "dead" is terminal — a write that failed too many times to keep retrying.
export type OpStatus = "pending" | "inflight" | "done" | "failed" | "dead";

// A data mutation against a Supabase table.
export interface WriteOperation {
  kind: "write";
  id: string; // unique operation id (outbox PK) — distinct from the target row
  rowId: string; // the target row's PK: client-generated UUID for inserts (=> idempotent replay), existing id for update/delete
  aggregate: Aggregate;
  op: WriteOp;
  table: string;
  payload: Record<string, unknown>;
  /** Local file path for an attachment that must upload before this row inserts. */
  attachmentLocalPath?: string | null;
  /** Payload field holding the Storage object key for the attachment (upload +
   * delete-cleanup). Defaults to "storage_path" (photos); expenses set
   * "receipt_storage_path" since that's their real column. */
  attachmentPathField?: string;
  /** Another operation id this one must run after (e.g. metadata after upload). */
  dependsOn?: string | null;
  /**
   * The signed-in user who queued this operation. The processor only replays an
   * operation under its owner's session: a queue that survived a sign-out (or a
   * session that simply expired) must never be replayed by whoever signs in
   * next, which would attribute one person's work to another — or, under RLS,
   * dead-letter it as a rejection. Absent on operations queued before this field
   * existed; those are adopted by the first signed-in user to drain after the
   * upgrade (Outbox.adoptUnowned), which is exactly who would have replayed them
   * before.
   */
  userId?: string | null;
  /**
   * Failures that said nothing about the write (no signal, a timeout, a 5xx).
   * They lengthen the backoff but do NOT count toward MAX_ATTEMPTS — see
   * outbox/errors.ts. Absent means zero.
   */
  transientFailures?: number;
  status: OpStatus;
  attempts: number;
  nextAttemptAt: number; // epoch ms
  createdAt: number;
  error?: string | null;
}

// A deferred server-side side-effect (a Bearer web-API call). These are
// coalesced by `coalesceKey` so repeated triggers for the same entity collapse
// to one, and only the latest matters (e.g. re-syncing a job's billing).
export type SideEffectKind =
  | "sync-billing"
  // Job-level billing reconcile. Needed when the entry-keyed sync can't be used
  // because the entry no longer exists (a DELETE) — the endpoint resolves the job
  // from the entry, so a post-delete entry-keyed call would 404 (Q6).
  | "sync-job-billing"
  | "sync-calendar"
  | "transcribe-voice-report"
  | "backflow-submit"
  | "assign-technicians"
  // A stage of the job's builder PO marked complete from site (0095).
  | "stage-complete"
  // A converted quote's subtotal → the job's `<job number>-1` PO. Server-side
  // because the job number is a serial the phone only learns after the insert.
  | "quote-po"
  // A new job's bookings get the cost centre picked on New Job (19 Nov 2026):
  // the job's PO line for it, added at $0 (or the job's `<n>-1` PO made at $0)
  // when it has none. Server-side for the same reason as quote-po.
  | "booking-cost-centre"
  // "Didn't make it" on a booking (0121): the technician flags (or clears)
  // their own booking. Server-side because job_bookings is office-written by
  // RLS; flag_booking_missed() is the narrow door. Coalesced per booking, so
  // a flag then an undo queued offline collapses to the undo.
  | "booking-missed"
  // A truck load logged on the phone (0111; UX audit Dec 2026): POST to the
  // job's cartage-loads route, idempotent on the phone's load id, so a driver
  // in a dead zone can keep logging and it lands when there is signal.
  | "cartage-load"
  // "Someone needs to come back" from Finish for today (0138, a draft until
  // applied): POST to the job's return-request route, idempotent on the
  // phone's request id. The office gets a push and a list on the schedule.
  | "return-request"
  // A backflow test from the photo of its signed report (14 Dec 2026): a
  // multipart POST of the staged photo + the form to /api/backflow/reports,
  // idempotent on the phone's testId. The photo is payload.photoKey.
  | "backflow-report"
  // A docket photo for extra work (0144, draft): it shows prices, so it is a
  // money document and never a job photo. Multipart POST of the staged photo
  // to /api/jobs/<job>/extra-work/<entry>/docket, idempotent on the phone's
  // materialId; the server files it and adds the material row.
  | "extra-work-docket";

export interface SideEffectOperation {
  kind: "side_effect";
  id: string;
  effect: SideEffectKind;
  coalesceKey: string; // e.g. `sync-billing:${entryId}` — dedupes queued duplicates
  payload: Record<string, unknown>;
  dependsOn?: string | null;
  /** See WriteOperation.userId. */
  userId?: string | null;
  /** See WriteOperation.transientFailures. */
  transientFailures?: number;
  status: OpStatus;
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  error?: string | null;
}

export type Operation = WriteOperation | SideEffectOperation;

export function isWrite(op: Operation): op is WriteOperation {
  return op.kind === "write";
}
export function isSideEffect(op: Operation): op is SideEffectOperation {
  return op.kind === "side_effect";
}
