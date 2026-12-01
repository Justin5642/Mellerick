// Large job documents straight to storage — camera inspection reports
// (Justin, 1 Dec 2026: "technicians … upload camera reports … off their
// phones into documents", as they did in Simpro). Reports are PDFs, sometimes
// big, sometimes a video, so they can't travel through a Vercel function as
// base64 (4.5 MB request cap — the old route takes 3 MB). Instead:
//
//   1. POST /api/jobs/[id]/documents/upload-url  — the server checks the
//      caller is on the job, the name/type/size, and PICKS THE PATH
//      (`{job}/{ts}_{name}`, the web Documents tab's shape — never one that
//      storage_object_is_money_document() would treat as a money file, never
//      chosen by the client), then asks storage for a signed upload URL AS THE
//      CALLER (so the job-documents insert policy is checked as them).
//   2. The phone PUTs the file to that URL, streamed from disk.
//   3. POST /api/jobs/[id]/documents/complete — the server checks the object
//      exists at a path of this job's shape, its size, and its first bytes
//      (PDF / JPEG / PNG / WebP / MP4 / MOV), then adds the job_documents row
//      AS THE CALLER (RLS 0065/0074/0117: the job's crew may add a document
//      that isn't office-only). A technician can't mark it office-only.
//
// Pure rules here (tested in tests/unit/job-document-upload.test.ts); the
// routes do the I/O.

/** 200 MB — a long camera-inspection video. The Supabase project's own upload limit must allow it. */
export const MAX_DIRECT_UPLOAD_BYTES = 200 * 1024 * 1024;

export type DirectUploadKind = "pdf" | "jpeg" | "png" | "webp" | "mp4" | "mov";

const KINDS: Record<DirectUploadKind, { ext: string; contentType: string }> = {
  pdf: { ext: "pdf", contentType: "application/pdf" },
  jpeg: { ext: "jpg", contentType: "image/jpeg" },
  png: { ext: "png", contentType: "image/png" },
  webp: { ext: "webp", contentType: "image/webp" },
  mp4: { ext: "mp4", contentType: "video/mp4" },
  mov: { ext: "mov", contentType: "video/quicktime" },
};

const BY_EXT: Record<string, DirectUploadKind> = {
  pdf: "pdf",
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
  mp4: "mp4",
  m4v: "mp4",
  mov: "mov",
};

const BY_TYPE: Record<string, DirectUploadKind> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

export const DIRECT_UPLOAD_HINT = "a PDF, a photo (JPEG, PNG, WebP) or a video (MP4, MOV)";

export const UPLOAD_ERRORS = {
  type: `That file can't be uploaded — choose ${DIRECT_UPLOAD_HINT}.`,
  size: `That file is too big — ${MAX_DIRECT_UPLOAD_BYTES / (1024 * 1024)} MB at most.`,
  empty: "That file is empty. Choose it again.",
  path: "That upload isn't for this job. Start the upload again.",
  missing: "The file didn't finish uploading. Try again.",
  sniff: `That file isn't ${DIRECT_UPLOAD_HINT}.`,
  officeOnly: "Only the office can mark a document office only.",
  folder: "Pick one of the folders.",
} as const;

export function kindInfo(kind: DirectUploadKind): { ext: string; contentType: string } {
  return KINDS[kind];
}

const extOf = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();

/** A file name safe for a storage key (and shown in the list), ending in `.ext`. */
export function safeDocumentName(name: unknown, ext: string): string {
  const raw = typeof name === "string" ? name.trim() : "";
  const base = (raw.replace(/\.[A-Za-z0-9]{1,5}$/, "") || "file").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[._-]+/, "").slice(0, 80) || "file";
  return `${base}.${ext}`;
}

/**
 * Checks an upload request before anything is signed: a name with an allowed
 * extension (or content type), a size within the limit. The kind decides the
 * stored extension; the bytes are checked again once uploaded.
 */
export function planDirectUpload(input: {
  fileName: unknown;
  size: unknown;
  contentType?: unknown;
}): { ok: true; kind: DirectUploadKind; fileName: string; contentType: string } | { ok: false; error: string } {
  const name = typeof input.fileName === "string" ? input.fileName.trim() : "";
  const type = typeof input.contentType === "string" ? input.contentType.toLowerCase().split(";")[0].trim() : "";
  const kind = BY_EXT[extOf(name)] ?? BY_TYPE[type];
  if (!kind) return { ok: false, error: UPLOAD_ERRORS.type };
  const size = typeof input.size === "number" ? input.size : NaN;
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: UPLOAD_ERRORS.empty };
  if (size > MAX_DIRECT_UPLOAD_BYTES) return { ok: false, error: UPLOAD_ERRORS.size };
  const info = KINDS[kind];
  return { ok: true, kind, fileName: safeDocumentName(name, info.ext), contentType: info.contentType };
}

/** Where the server puts a direct upload: the web tab's own shape. */
export function directUploadPath(jobId: string, fileName: string, now = Date.now()): string {
  return `${jobId}/${now}_${fileName}`;
}

/**
 * True when `path` is one the upload-url route could have handed out for this
 * job: `{jobId}/{digits}_{safe name}` — one level, no money-file shape
 * (expense-, expense-receipt-, variations/), nothing else.
 */
export function isDirectUploadPath(jobId: string, path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith(`${jobId}/`)) return false;
  const rest = path.slice(jobId.length + 1);
  return /^\d{10,16}_[a-zA-Z0-9][a-zA-Z0-9._-]{0,90}\.(pdf|jpg|png|webp|mp4|mov)$/.test(rest);
}

/** The file name shown for a stored path: the part after `{ts}_`. */
export function fileNameFromPath(path: string): string {
  const last = path.slice(path.lastIndexOf("/") + 1);
  return last.replace(/^\d+_/, "");
}

/** What the first bytes say the file really is (≥ 12 bytes needed). */
export function sniffDirectUpload(head: Uint8Array): DirectUploadKind | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, j) => head[i + j] === b);
  const ascii = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)));
  if (ascii(0, "%PDF-")) return "pdf";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
  if (ascii(4, "ftyp")) return ascii(8, "qt  ") ? "mov" : "mp4";
  // Older QuickTime files start with a moov/mdat/wide/free atom, not ftyp.
  if (ascii(4, "moov") || ascii(4, "mdat") || ascii(4, "wide") || ascii(4, "free")) return "mov";
  return null;
}

/** MP4 and MOV are both ISO media: either extension is fine for either. */
export function sniffMatches(expected: DirectUploadKind, actual: DirectUploadKind | null): boolean {
  if (!actual) return false;
  if (actual === expected) return true;
  const video = (k: DirectUploadKind) => k === "mp4" || k === "mov";
  return video(expected) && video(actual);
}

/** The kind a stored path's extension stands for. */
export function kindOfPath(path: string): DirectUploadKind | null {
  return BY_EXT[extOf(path)] ?? null;
}
