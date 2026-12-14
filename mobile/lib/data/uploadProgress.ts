// Per-file upload progress for the outbox's Storage uploads (UX audit, Dec
// 2026): the Photos tab shows "Uploading 45%" on a photo while its file goes
// up, instead of a grid that gives no sign anything is happening. The gateway
// reports from FileSystem.createUploadTask's progress callback; screens listen.
// In memory only — after a restart a queued photo just reads "Waiting".

import type { Operation } from "./outbox/types";

export type UploadState = { state: "uploading"; fraction: number } | { state: "failed" };

type Listener = () => void;
const progress = new Map<string, UploadState>();
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

/** Called by the gateway while a file goes up. `path` is the Storage key. */
export function reportUploadProgress(path: string, sent: number, total: number): void {
  const fraction = total > 0 ? Math.max(0, Math.min(1, sent / total)) : 0;
  const prev = progress.get(path);
  // Only re-render on a visible change (whole per cent).
  if (prev?.state === "uploading" && Math.round(prev.fraction * 100) === Math.round(fraction * 100)) return;
  progress.set(path, { state: "uploading", fraction });
  emit();
}

export function reportUploadFinished(path: string): void {
  if (progress.delete(path)) emit();
}

export function reportUploadFailed(path: string): void {
  progress.set(path, { state: "failed" });
  emit();
}

export function uploadState(path: string): UploadState | null {
  return progress.get(path) ?? null;
}

export function subscribeUploadProgress(l: Listener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** "Uploading 45%" / "Waiting to upload" / "Upload failed — will retry". */
export function uploadLabel(s: UploadState | null): string {
  if (!s) return "Waiting to upload";
  if (s.state === "failed") return "Upload failed — will retry";
  return `Uploading ${Math.round(s.fraction * 100)}%`;
}

/** This job's photos still waiting in the outbox (inserts not yet sent): row id → Storage key. */
export function waitingPhotos(ops: readonly Operation[], jobId: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of ops) {
    if (o.kind !== "write" || o.table !== "job_photos" || o.op !== "insert") continue;
    if (o.status === "done" || o.status === "dead" || o.payload.job_id !== jobId) continue;
    out.set(o.rowId, typeof o.payload.storage_path === "string" ? o.payload.storage_path : "");
  }
  return out;
}

/**
 * This job's photos the server refused after every retry ('dead'). They used
 * to drop off the grid with no word, which reads as a lost photo; the file is
 * still on the phone and Try again (retryDead) sends it again.
 */
export function failedPhotoCount(ops: readonly Operation[], jobId: string): number {
  let n = 0;
  for (const o of ops) {
    if (o.kind === "write" && o.table === "job_photos" && o.op === "insert" && o.status === "dead" && o.payload.job_id === jobId) n++;
  }
  return n;
}

/** How many photos of this job are still waiting in the outbox. */
export function waitingPhotoCount(ops: readonly Operation[], jobId: string): number {
  return waitingPhotos(ops, jobId).size;
}

/** "3 waiting to upload", or null when none. */
export function waitingBadge(n: number): string | null {
  return n > 0 ? `${n} waiting to upload` : null;
}
