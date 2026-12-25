import * as FileSystem from "expo-file-system/legacy";
import { resolveAttachmentUri } from "./outbox/orphanAttachments";
import { supabase } from "../supabase";
import { STORAGE_TIMEOUT_MS, fetchWithTimeout } from "../fetchWithTimeout";
import { TransientSyncError, isTransientStatus, syncError } from "./outbox/errors";
import type { SupabaseGateway, ApiBridge } from "./gateway";
import type { SideEffectKind } from "./outbox/types";
import { OUTBOX_ATTACHMENT_DIR } from "./attachments";
import { withoutMissingOptionalColumns } from "./optionalColumns";
import { reportUploadFailed, reportUploadFinished, reportUploadProgress } from "./uploadProgress";

// Real gateway: the processor's writes hit Supabase through here. All reads
// still go through supabase-js elsewhere, so RLS + the rate-stripped views
// remain the authorization boundary (no second authz surface — the reason we
// chose the outbox over PowerSync for this app).
export const supabaseGateway: SupabaseGateway = {
  async insertRow(table, row) {
    // `status` travels with every failure from here down: 0 (no connection,
    // timeout) and 5xx say nothing about the write and must not spend its
    // dead-letter budget — see outbox/errors.ts.
    let { error, status } = await supabase.from(table).insert(row);
    // A column whose migration is not applied yet (optionalColumns.ts): once more without it.
    const trimmed = withoutMissingOptionalColumns(table, row, error);
    if (trimmed) ({ error, status } = await supabase.from(table).insert(trimmed));
    if (!error) return;
    // 23505 = unique_violation, and it means two very different things here.
    //
    // PRIMARY KEY violated → this is the outbox replaying a write that already
    // landed (we never saw the first response). Report success WITHOUT
    // overwriting whatever the row holds now — that is the idempotency the
    // durable outbox depends on.
    //
    // SECONDARY unique constraint violated (inventory.sku, variation_types.name)
    // → a genuinely NEW row collided with a DIFFERENT existing one. Nothing was
    // written. Swallowing it would mark the operation done and lose the record
    // silently, with the user believing they had saved it. Surface it.
    if (error.code === "23505" && isReplayOfSameRow(table, error.message)) return;
    throw syncError(`${table} insert: ${error.message}`, status);
  },
  async updateRow(table, id, patch) {
    // `count: "exact"` because A WRITE THAT AFFECTED NO ROWS IS NOT A WRITE.
    //
    // PostgREST does not return an error when an UPDATE matches nothing: RLS
    // filters the row out and the statement succeeds against zero rows. Checking
    // only `error` therefore reported success for an edit that never happened —
    // the processor marked the operation done and removed it from the outbox,
    // leaving no error, no dead letter and no badge. The same shape as the
    // geofence and clock-in defects: asking "did it fail?" when the question is
    // "did it happen?".
    let { error, count, status } = await supabase
      .from(table)
      .update(patch, { count: "exact" })
      .eq("id", id);
    // A column whose migration is not applied yet (optionalColumns.ts): once
    // more without it. An edit of nothing but that column has nothing left to
    // write — done, not a dead letter.
    const trimmed = withoutMissingOptionalColumns(table, patch, error);
    if (trimmed && Object.keys(trimmed).length === 0) return;
    if (trimmed) ({ error, count, status } = await supabase.from(table).update(trimmed, { count: "exact" }).eq("id", id));
    if (error) throw syncError(`${table} update: ${error.message}`, status);

    // An ABSENT count is not zero. Some PostgREST configurations omit the
    // header, and treating that as failure would dead-letter every healthy
    // write — worse than the bug being fixed. Only an explicit zero is a loss.
    if (count === 0) {
      throw new Error(
        `${table} update affected no rows (id ${id}) — the row is missing or RLS denied it. ` +
          `Failing rather than reporting success, so the operation is retried and surfaced instead of vanishing.`
      );
    }
  },
  async deleteRow(table, id) {
    // Zero rows deleted has two opposite causes, and PostgREST reports them
    // identically — no error, no rows:
    //
    //   the row was already gone   an outbox replay of a delete that landed.
    //                              Success; dead-lettering it strands the op.
    //   RLS refused it             the row is still there and the user has been
    //                              told it was deleted. Loss.
    //
    // Counting is not enough to tell them apart, so ask whether the row
    // SURVIVED. That is one extra round trip, and only on the zero-row path.
    //
    // Migration 0049 (applied 2026-08-22) makes job_photos deletable only by
    // office/admin or the assigned technician, which makes the RLS-refusal
    // case reachable — everything above here treats a resolved promise as done
    // (the processor marks the op complete, the outbox drops it, the badge
    // clears). Same reasoning as updateRow's `count: "exact"` above.
    const { error, count, status } = await supabase.from(table).delete({ count: "exact" }).eq("id", id);
    // A missing row on replay is success (idempotent delete).
    if (error && !/not found/i.test(error.message)) throw syncError(`${table} delete: ${error.message}`, status);

    // An ABSENT count is not zero — some PostgREST configurations omit the
    // header, and probing on every delete would turn an unreadable-but-deleted
    // row into a dead letter. Only an explicit zero is worth asking about.
    if (count !== 0) return;

    const { data: survivor, error: checkError } = await supabase
      .from(table)
      .select("id")
      .eq("id", id)
      .maybeSingle();

    // If the check itself failed we know nothing, and guessing "denied" would
    // dead-letter a delete that may well have happened. Stay quiet.
    if (checkError || !survivor) return;

    throw new Error(
      `${table} delete affected no rows (id ${id}) but the row is still present — RLS denied it. ` +
        `Failing rather than reporting success, so the operation is retried and surfaced instead of vanishing.`
    );
  },
  async uploadObject(bucket, path, localUri) {
    await uploadFileToStorage(bucket, path, resolveAttachmentUri(localUri, OUTBOX_ATTACHMENT_DIR));
  },
  async removeObject(bucket, path) {
    // Best-effort, never throws. NOTE THE ORDER: the processor calls this
    // BEFORE deleteRow (processor.ts, "delete" case), so it does not run
    // behind the row delete's RLS check. It is still safe because storage and
    // the row are scoped by the same predicate (migration 0049, applied
    // 2026-08-22): a caller the row delete would refuse is refused here too,
    // so their file is not removed, and an authorized caller cannot be refused
    // here. What
    // remains is genuine best-effort: a storage
    // hiccup must never dead-letter the row delete behind it, and "not found"
    // is success on an idempotent replay.
    //
    // Note this cannot detect a denial even if it wanted to — a bulk remove
    // that RLS filters returns HTTP 200 with an empty array, not an error, so
    // the catch below would not fire either way.
    try {
      await supabase.storage.from(bucket).remove([path]);
    } catch {
      // ignore — object cleanup must never block the row delete
    }
  },
  async cleanupAttachment(localUri) {
    // Best-effort: a leftover local file must never fail or block a synced write.
    try {
      await FileSystem.deleteAsync(resolveAttachmentUri(localUri, OUTBOX_ATTACHMENT_DIR), { idempotent: true });
    } catch {
      // ignore — orphaned temp file at worst
    }
  },
  async listStagedAttachments() {
    // Best-effort inventory of the staging directory. Housekeeping only, so any
    // failure — directory absent on a fresh install, permissions, a file that
    // vanished between the listing and the stat — degrades to "reclaim nothing
    // this pass" rather than disturbing the drain.
    try {
      const names = await FileSystem.readDirectoryAsync(OUTBOX_ATTACHMENT_DIR);
      const files = await Promise.all(
        names.map(async (name) => {
          const uri = `${OUTBOX_ATTACHMENT_DIR}${name}`;
          try {
            const info = await FileSystem.getInfoAsync(uri);
            if (!info.exists || info.isDirectory) return null;
            // modificationTime is SECONDS in expo-file-system; the selector works
            // in ms. A missing value becomes "now", which keeps the file — the
            // safe direction.
            const modifiedAt = info.modificationTime ? info.modificationTime * 1000 : Date.now();
            return { uri, modifiedAt };
          } catch {
            return null;
          }
        })
      );
      return files.filter((f): f is { uri: string; modifiedAt: number } => f !== null);
    } catch {
      return [];
    }
  },
};

/**
 * True when a unique_violation names a PRIMARY KEY constraint — i.e. the same
 * row is being inserted twice, which is exactly what an outbox replay looks
 * like. Postgres reports these as `<table>_pkey`.
 *
 * When the constraint cannot be identified we treat it as a replay: the cost is
 * at worst one lost row in an ambiguous case, whereas throwing would dead-letter
 * a legitimately-replayed write forever and block the whole queue behind it.
 *
 * That ambiguous branch is the only path on which a write disappears without
 * surfacing an error, so it warns unconditionally — a report of a missing row is
 * otherwise impossible to attribute after the fact.
 */
function isReplayOfSameRow(table: string, message: string): boolean {
  const named = message.match(/constraint "([^"]+)"/);
  if (!named) {
    console.warn(`[outbox] ${table}: unique violation with no constraint name — assuming replay, row dropped:`, message);
    return true;
  }
  // One open work entry per person per job (migration 0090): the background
  // clock got there first, so this clock-in is already true. Dropping it is right; surfacing it would show the tech an
  // error for being clocked in.
  //
  // KNOWN CONSEQUENCE (outbox audit, 18 Dec 2026): the dropped clock-in's row id
  // never exists on the server, but the phone still holds it. A later clock-off
  // on that id matches zero rows, is refused, and goes dead after MAX_ATTEMPTS
  // ("not synced" sheet), while the server's open entry from the background
  // clock keeps running until someone closes it. Not changed here: fixing it
  // means clock-off falling back to the person's open entry on that job.
  return named[1].endsWith("_pkey") || named[1] === "time_entries_one_open_work_entry";
}

function guessContentType(path: string): string {
  if (/\.png$/i.test(path)) return "image/png";
  if (/\.jpe?g$/i.test(path)) return "image/jpeg";
  if (/\.(m4a|mp4|aac)$/i.test(path)) return "audio/mp4";
  if (/\.wav$/i.test(path)) return "audio/wav";
  if (/\.caf$/i.test(path)) return "audio/x-caf";
  return "application/octet-stream";
}

/**
 * Upload a local file to Supabase Storage straight from disk.
 *
 * WHY NOT supabase.storage.upload. That takes the bytes in memory, so the file
 * was read whole as base64 (1.33x its size, as a JS string) and decoded into an
 * ArrayBuffer (1x again) — over 2x the file held in the JS heap at once. A
 * multi-minute voice-report recording is tens of MB; on a low-end Android that
 * is an out-of-memory crash mid-drain, and because reclaimInflight charges a
 * crash as an attempt, the recording dead-letters after eight of them.
 *
 * FileSystem's native upload streams the file from its path, never entering
 * JS. It hits the same endpoint supabase-js does (POST
 * /storage/v1/object/<bucket>/<path>) with the same headers: the user's bearer
 * token (so Storage RLS applies exactly as before), the anon apikey, and
 * x-upsert so a replay overwrites idempotently.
 *
 * Bounded at STORAGE_TIMEOUT_MS by cancelling the task — the native upload does
 * not go through fetch, so lib/fetchWithTimeout.ts cannot cover it.
 */
async function uploadFileToStorage(bucket: string, path: string, localUri: string): Promise<void> {
  const { data, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new TransientSyncError(`storage ${bucket}/${path}: session unavailable: ${sessionError.message}`);
  const token = data.session?.access_token;
  // No session is not the file's fault; it must not spend the upload's attempts.
  if (!token) throw new TransientSyncError(`storage ${bucket}/${path}: no signed-in session`);

  // Same path normalisation as storage-js (_removeEmptyFolders), each segment
  // encoded so a space or '#' in a file name cannot break the URL.
  const cleanPath = path.replace(/^\/|\/$/g, "").replace(/\/+/g, "/");
  const encoded = cleanPath.split("/").map(encodeURIComponent).join("/");
  const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/storage/v1/object/${encodeURIComponent(bucket)}/${encoded}`;

  // A file that isn't on the phone will never upload. Say so — as a counted
  // failure, so it reaches the "not synced" list with a reason — instead of
  // the native upload throwing and being retried as "no signal" for ever.
  const info = await FileSystem.getInfoAsync(localUri).catch(() => null);
  if (info && !info.exists) {
    throw new Error(`storage ${bucket}/${path}: the file is missing from this phone`);
  }

  const task = FileSystem.createUploadTask(url, localUri, {
    httpMethod: "POST",
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "",
      "Content-Type": guessContentType(path),
      "x-upsert": "true", // idempotent re-upload on replay
      "cache-control": "max-age=3600", // storage-js's default
    },
  }, (p) => reportUploadProgress(path, p.totalBytesSent, p.totalBytesExpectedToSend));

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void task.cancelAsync().catch(() => {});
  }, STORAGE_TIMEOUT_MS);
  let result: FileSystem.FileSystemUploadResult | null | undefined;
  try {
    result = await task.uploadAsync();
  } catch (e) {
    // A thrown upload is a transport failure (no connection, cancelled by the
    // deadline) — never a verdict on the file.
    const reason = timedOut ? `timed out after ${STORAGE_TIMEOUT_MS}ms` : e instanceof Error ? e.message : String(e);
    reportUploadFailed(path);
    throw new TransientSyncError(`storage ${bucket}/${path}: ${reason}`);
  } finally {
    clearTimeout(timer);
  }
  // A cancelled task resolves with nothing rather than throwing.
  if (!result) {
    reportUploadFailed(path);
    throw new TransientSyncError(`storage ${bucket}/${path}: ${timedOut ? `timed out after ${STORAGE_TIMEOUT_MS}ms` : "upload cancelled"}`);
  }
  if (result.status >= 200 && result.status < 300) {
    reportUploadFinished(path);
    return;
  }
  reportUploadFailed(path);

  let message = `HTTP ${result.status}`;
  try {
    const body = JSON.parse(result.body) as { message?: string; error?: string };
    message = body.message ?? body.error ?? message;
  } catch {
    // non-JSON error page — the status is all there is
  }
  const err = `storage ${bucket}/${path}: ${message}`;
  throw isTransientStatus(result.status) ? new TransientSyncError(err) : new Error(err);
}

// Bearer web-API bridge for deferred server-side side-effects. Attaches the
// current Supabase access token.
const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL;

const sideEffectPath: Record<SideEffectKind, (p: Record<string, unknown>) => string> = {
  "sync-billing": (p) => `/api/time-entries/${p.entryId}/sync-billing`,
  "sync-job-billing": (p) => `/api/jobs/${p.jobId}/sync-billing`,
  "sync-calendar": (p) => `/api/jobs/${p.jobId}/sync-calendar`,
  "transcribe-voice-report": (p) => `/api/jobs/${p.jobId}/transcribe-voice-report`,
  "backflow-submit": (p) => `/api/backflow/tests/${p.testId}/submit`,
  "assign-technicians": (p) => `/api/jobs/${p.jobId}/set-assignments`,
  "stage-complete": (p) => `/api/jobs/${p.jobId}/stages/${p.stageId}/complete`,
  "quote-po": (p) => `/api/jobs/${p.jobId}/quote-po`,
  "booking-cost-centre": (p) => `/api/jobs/${p.jobId}/booking-cost-centre`,
  "booking-missed": (p) => `/api/jobs/${p.jobId}/bookings/${p.bookingId}/missed`,
  "cartage-load": (p) => `/api/jobs/${p.jobId}/cartage-loads`,
  "return-request": (p) => `/api/jobs/${p.jobId}/return-request`,
  "backflow-report": () => `/api/backflow/reports`,
  "extra-work-docket": (p) => `/api/jobs/${p.jobId}/extra-work/${p.entryId}/docket`,
};

/** A side effect that sends a staged file as multipart instead of JSON. */
function multipartBody(effect: SideEffectKind, payload: Record<string, unknown>): FormData | null {
  if (effect === "extra-work-docket") {
    const key = payload.photoKey;
    if (typeof key !== "string" || !key) throw new Error("extra-work-docket: no docket photo queued with it");
    const body = new FormData();
    body.append("photo", { uri: resolveAttachmentUri(`${OUTBOX_ATTACHMENT_DIR}${key}`, OUTBOX_ATTACHMENT_DIR), name: "docket.jpg", type: "image/jpeg" } as unknown as Blob);
    body.append("materialId", String(payload.materialId ?? ""));
    return body;
  }
  if (effect !== "backflow-report") return null;
  const key = payload.photoKey;
  if (typeof key !== "string" || !key) throw new Error("backflow-report: no report photo queued with it");
  const body = new FormData();
  // React Native's FormData streams a { uri, name, type } file from disk.
  body.append("file", { uri: resolveAttachmentUri(`${OUTBOX_ATTACHMENT_DIR}${key}`, OUTBOX_ATTACHMENT_DIR), name: "report.jpg", type: "image/jpeg" } as unknown as Blob);
  body.append("data", JSON.stringify(payload.data ?? {}));
  return body;
}

/**
 * How long a side-effect call may hang before the drain gives up on it.
 *
 * `fetch` has NO default timeout. On a flaky mobile connection — a van moving
 * between cells, a site with one bar — a request can stay open indefinitely.
 * Because the processor drains strictly one operation at a time, a single hung
 * call stalls the ENTIRE queue behind it: every subsequent clock-out, photo and
 * variation waits on a promise that will never settle, with the badge showing a
 * pending count that never moves and no error anywhere.
 *
 * 30s is well past a healthy round trip on a poor connection, so a timeout here
 * means something is genuinely wrong. Timing out is also strictly better than
 * hanging: the operation is marked failed, backed off, and retried, and the rest
 * of the queue keeps moving.
 */
const SIDE_EFFECT_TIMEOUT_MS = 30_000;

export const apiBridge: ApiBridge = {
  async callSideEffect(effect, payload) {
    // THROW, do not return. This used to `return` ("degrade gracefully"), and
    // the processor treats a resolved dispatch as success: on a build shipped
    // without EXPO_PUBLIC_API_BASE_URL every billing sync, calendar sync,
    // backflow submission and technician assignment was marked done and pruned
    // without ever leaving the phone. Throwing keeps the operation queued and,
    // after MAX_ATTEMPTS, dead-lettered — which is reported, so the missing
    // configuration is found instead of silently eating the office's work.
    if (!API_BASE_URL) {
      throw new Error(`${effect}: EXPO_PUBLIC_API_BASE_URL is not set in this build — the office server cannot be reached`);
    }
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;

    const form = multipartBody(effect, payload);
    let res: Response;
    try {
      res = await fetchWithTimeout(
        `${API_BASE_URL}${sideEffectPath[effect](payload)}`,
        {
          method: "POST",
          // multipart sets its own Content-Type (with the boundary).
          headers: {
            ...(form ? {} : { "Content-Type": "application/json" }),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: form ?? JSON.stringify(payload),
        },
        // A photo on one bar of signal needs longer than a JSON call.
        form ? STORAGE_TIMEOUT_MS : SIDE_EFFECT_TIMEOUT_MS
      );
    } catch (e) {
      // A timeout surfaces as a bare "Aborted"/"timed out", which tells whoever
      // reads the dead-letter nothing. Name the effect and the limit. Transport
      // failures are transient either way (outbox/errors.ts).
      const reason =
        e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")
          ? `timed out after ${SIDE_EFFECT_TIMEOUT_MS}ms`
          : e instanceof Error
            ? e.message
            : String(e);
      throw new TransientSyncError(`${effect}: ${reason}`);
    }
    if (!res.ok) throw syncError(`${effect}: HTTP ${res.status}`, res.status);
    // The server has the photo now; drop the staged copy. Never throws.
    if (form && typeof payload.photoKey === "string") {
      await FileSystem.deleteAsync(`${OUTBOX_ATTACHMENT_DIR}${payload.photoKey}`, { idempotent: true }).catch(() => {});
    }
  },
};
