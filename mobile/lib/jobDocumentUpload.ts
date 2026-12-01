import * as FileSystem from "expo-file-system/legacy";
import { OfficeApiError, officeApi } from "./officeApi";
import { prepareImage } from "./imageUpload";
import { pickDocuments, isPickedImage, formatPickedBytes, type PickedFile } from "./documentPicker";
import type { DocumentFolder } from "./documentFolders";

// Job documents from the phone — technicians on the job AND office (Dec 2026:
// Justin wants the crew to upload camera inspection reports "off their phones
// into documents", as they did in Simpro, for the office to download and send).
//
// A report is often a big PDF or a video, too big to travel as base64 through
// the web server (3 MB). So the upload goes straight to storage
// (web: lib/job-document-upload.ts):
//   1. POST /api/jobs/[id]/documents/upload-url — the server checks we're on
//      the job, the name/type/size, picks the path and signs an upload URL;
//   2. the file is PUT to that URL, STREAMED FROM DISK (createUploadTask — a
//      200 MB video never sits in the JS heap), with progress;
//   3. POST …/documents/complete — the server checks the bytes and adds the
//      row as us (RLS: the crew may add a document that isn't office-only).
//
// ONLINE ONLY, not the outbox: the server checks the file before it is listed,
// a 200 MB video queued for later would sit on the phone unannounced, and the
// technician should see at once that the office has it. Offline it says so.

export const UPLOAD_NEEDS_SIGNAL = "Uploading needs signal. Try again when you have it.";

/** Matches the server's limit (lib/job-document-upload.ts MAX_DIRECT_UPLOAD_BYTES). */
export const MAX_DOCUMENT_UPLOAD_BYTES = 200 * 1024 * 1024;

/** What the picker offers: PDFs, photos and videos. */
export const DOCUMENT_PICKER_TYPES = ["application/pdf", "image/*", "video/mp4", "video/quicktime"];

const UPLOAD_TIMEOUT_MS = 20 * 60 * 1000;

const extOf = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
};

/** The content type for a picked file (by its name, else what the OS said); null when not allowed. */
export function documentContentType(file: Pick<PickedFile, "name" | "mimeType">): string | null {
  const byExt = CONTENT_TYPES[extOf(file.name)];
  if (byExt) return byExt;
  const t = file.mimeType ?? "";
  return Object.values(CONTENT_TYPES).includes(t) ? t : null;
}

/** Why a picked file can't be uploaded as a job document — null when it can. */
export function documentUploadProblem(file: PickedFile): string | null {
  const photo = isPickedImage(file);
  if (!photo && !documentContentType(file)) {
    return `${file.name} can't be uploaded — choose a PDF, a photo or a video (MP4, MOV).`;
  }
  if (!photo && file.size != null && file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
    return `${file.name} is ${formatPickedBytes(file.size)} — ${formatPickedBytes(MAX_DOCUMENT_UPLOAD_BYTES)} at most.`;
  }
  return null;
}

/** "Camera report.pdf" + label "CCTV Lot 12" → "CCTV Lot 12.pdf" (the extension stays the file's own). */
export function documentUploadName(label: string, originalName: string): string {
  const ext = extOf(originalName);
  const base = (label.trim() || originalName.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim() || "Document").slice(0, 80);
  return ext ? `${base}.${ext}` : base;
}

export interface DocumentToUpload {
  uri: string;
  /** The name with its extension, e.g. "CCTV Lot 12.pdf". */
  fileName: string;
  size: number;
  contentType: string;
}

/**
 * Opens the phone's files for ONE PDF / photo / video. A photo (HEIC too) is
 * shrunk to a JPEG first, as the camera path does. Null when cancelled.
 */
export async function pickJobDocument(): Promise<{ ok: true; file: PickedFile } | { ok: false; error: string } | null> {
  let files: PickedFile[] | null;
  try {
    files = await pickDocuments({ types: DOCUMENT_PICKER_TYPES });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't open your files." };
  }
  if (!files) return null;
  const problem = documentUploadProblem(files[0]);
  return problem ? { ok: false, error: problem } : { ok: true, file: files[0] };
}

/** Turns a picked file (or a camera photo, given as an image) into what the upload sends. */
export async function prepareDocument(source: { uri: string; name: string; mimeType?: string | null; image: boolean }, label: string): Promise<DocumentToUpload> {
  let uri = source.uri;
  let name = documentUploadName(label, source.name);
  let contentType = documentContentType({ name: source.name, mimeType: source.mimeType ?? null });
  if (source.image) {
    uri = (await prepareImage(source.uri)).uri;
    name = documentUploadName(label, `${source.name.replace(/\.[A-Za-z0-9]{1,5}$/, "")}.jpg`);
    contentType = "image/jpeg";
  }
  if (!contentType) throw new Error("That file can't be uploaded — choose a PDF, a photo or a video (MP4, MOV).");
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) throw new Error("The file isn't on this phone any more. Choose it again.");
  const size = "size" in info && typeof info.size === "number" ? info.size : 0;
  if (size > MAX_DOCUMENT_UPLOAD_BYTES) {
    throw new Error(`That file is ${formatPickedBytes(size)} — ${formatPickedBytes(MAX_DOCUMENT_UPLOAD_BYTES)} at most.`);
  }
  return { uri, fileName: name, size, contentType };
}

function offline(e: unknown): Error {
  if (e instanceof OfficeApiError && e.status === 0 && /No connection/.test(e.message)) return new Error(`No connection. ${UPLOAD_NEEDS_SIGNAL}`);
  return e instanceof Error ? e : new Error("Not uploaded. Try again.");
}

/**
 * Uploads a document to the job: signed URL → streamed PUT → complete.
 * `onProgress` gets 0..1. Resolves with the new row's id and the folder it
 * landed in (null = Other — e.g. Plans/Repairs while the drafted 0126 is not applied).
 */
export async function uploadJobDocumentFile(
  jobId: string,
  doc: DocumentToUpload,
  opts: { folder: DocumentFolder | null; officeOnly?: boolean; onProgress?: (fraction: number) => void }
): Promise<{ id: string; fileName: string; folder: DocumentFolder | null }> {
  const base = `/api/jobs/${encodeURIComponent(jobId)}/documents`;
  let ticket: { path: string; signedUrl: string; contentType: string };
  try {
    ticket = await officeApi(`${base}/upload-url`, {
      method: "POST",
      body: { fileName: doc.fileName, size: doc.size, contentType: doc.contentType },
    });
  } catch (e) {
    throw offline(e);
  }

  const task = FileSystem.createUploadTask(
    ticket.signedUrl,
    doc.uri,
    {
      httpMethod: "PUT",
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        "Content-Type": ticket.contentType,
        apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "",
        "x-upsert": "false",
      },
    },
    (p) => {
      if (opts.onProgress && p.totalBytesExpectedToSend > 0) opts.onProgress(Math.min(1, p.totalBytesSent / p.totalBytesExpectedToSend));
    }
  );
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void task.cancelAsync().catch(() => {});
  }, UPLOAD_TIMEOUT_MS);
  let result: FileSystem.FileSystemUploadResult | null | undefined;
  try {
    result = await task.uploadAsync();
  } catch {
    throw new Error(timedOut ? "The upload took too long. Try again on a better connection." : `The upload stopped. ${UPLOAD_NEEDS_SIGNAL}`);
  } finally {
    clearTimeout(timer);
  }
  if (!result) throw new Error(timedOut ? "The upload took too long. Try again on a better connection." : "The upload was cancelled.");
  if (result.status === 413) throw new Error("That file is bigger than the server accepts.");
  if (result.status < 200 || result.status >= 300) throw new Error("Couldn't upload the file. Try again.");

  try {
    return await officeApi(`${base}/complete`, {
      method: "POST",
      body: { path: ticket.path, folder: opts.folder, officeOnly: opts.officeOnly === true },
    });
  } catch (e) {
    throw offline(e);
  }
}

/** The Plans of the other jobs at this job's site (online; [] when unreadable). */
export interface SitePlan {
  id: string;
  job_id: string;
  job_number: number | null;
  job_title: string | null;
  file_name: string;
  file_size: number | null;
  file_type: string | null;
  created_at: string;
  storage_path: string;
}

export async function loadSitePlans(jobId: string): Promise<SitePlan[]> {
  try {
    const res = await officeApi<{ plans?: SitePlan[] }>(`/api/jobs/${encodeURIComponent(jobId)}/site-plans`);
    return Array.isArray(res.plans) ? res.plans : [];
  } catch {
    return [];
  }
}
