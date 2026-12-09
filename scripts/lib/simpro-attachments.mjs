/**
 * Pure rules for copying Simpro job attachments into the app
 * (scripts/simpro-attachments-audit.mjs). No network, no database — tested in
 * tests/unit/simpro-attachments.test.ts.
 *
 * The money rule applies: technicians must never see a price. Photos have no
 * "office only" switch, so an image whose name says it is a money document
 * (a photographed invoice or docket) goes to Documents, hidden from
 * technicians. A copied document is hidden from technicians unless it is
 * plainly safe — a CAD drawing, or a plan — and no money name. The office
 * can un-hide a document on its Documents tab (the lock icon).
 */

import { classifyByName, MONEY_NAME } from "../audit-job-documents.mjs";

/** The app's folder keys (lib/document-folders.ts DOCUMENT_FOLDERS; pinned by the test). */
export const FOLDER_KEYS = [
  "plans",
  "site_docs",
  "drains",
  "soil_rock",
  "r1",
  "r2",
  "rough_in",
  "fit_off",
  "camera_inspections",
  "repairs",
];

/** Supabase Storage refuses files over 50 MB (the hosted project's default). */
export const MAX_BYTES = 50 * 1024 * 1024;

const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "avi", "wmv", "mkv", "3gp", "webm", "mpg", "mpeg"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp", "tif", "tiff"]);

export function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name ?? "");
  return m ? m[1].toLowerCase() : "";
}

/**
 * Folder rules, first match wins. Checked against the Simpro folder's name
 * first (the office filed it there on purpose), then the file name.
 * Order matters: "camera inspection" must win over "inspection".
 */
/** @type {Array<[string, RegExp]>} */
const FOLDER_RULES = [
  ["camera_inspections", /\b(cctv|camera|pipe[\s_-]*inspection|drain[\s_-]*inspection|video[\s_-]*inspection)/i],
  ["repairs", /\b(repair|rectif|defect)/i],
  ["soil_rock", /\b(soil|rock|geo[\s_-]*tech)/i],
  ["rough_in", /\brough[\s_-]*in/i],
  ["fit_off", /\bfit[\s_-]*off/i],
  ["r1", /^r1$|\br1[\s_-]+(inspection|stage)/i],
  ["r2", /^r2$|\br2[\s_-]+(inspection|stage)/i],
  ["plans", /\b(plans?|drawings?|layout|architect|engineer|hydraulic|survey|elevation|floor[\s_-]*plan|site[\s_-]*plan)\b/i],
  ["drains", /\b(drain|drainage|sewer|stormwater|storm[\s_-]*water|lpd|legal[\s_-]*point|as[\s_-]*con|as[\s_-]*built)/i],
  ["site_docs", /\b(swms|jsa|permit|induction|site[\s_-]*docs?|consent|compliance|certificate|coc|inspection|safety|report)/i],
];

/** The Simpro folder's name from a listed file, whatever shape the API used. */
export function simproFolderName(file) {
  const f = file?.Folder;
  if (!f) return "";
  if (typeof f === "string") return f;
  return typeof f.Name === "string" ? f.Name : "";
}

/**
 * Which app folder a Simpro attachment belongs in, or null for "Other".
 * @param {string | null | undefined} simproFolder
 * @param {string | null | undefined} fileName
 * @returns {string | null}
 */
export function folderFor(simproFolder, fileName) {
  const folder = (simproFolder ?? "").trim();
  const bare = (fileName ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ");
  for (const text of [folder, bare]) {
    if (!text) continue;
    for (const [key, re] of FOLDER_RULES) if (re.test(text)) return key;
  }
  return null;
}

export function isVideo(fileName, mimeType) {
  return (mimeType ?? "").startsWith("video/") || VIDEO_EXT.has(extOf(fileName));
}

export function isImage(fileName, mimeType) {
  const mime = mimeType ?? "";
  if (mime.startsWith("image/")) return true;
  if (mime && mime !== "application/octet-stream") return false;
  return IMAGE_EXT.has(extOf(fileName));
}

/**
 * Where a Simpro attachment goes:
 *   { kind: "photo" }                      job_photos
 *   { kind: "document", officeOnly }       job_documents
 *   { kind: "skip", reason }               not copied (videos — shared by link
 *                                          (Justin, 1 Dec 2026) — and files too big)
 */
/**
 * @param {{ fileName: string, mimeType?: string | null, bytes?: number, folder: string | null }} file
 * @returns {{ kind: "photo" } | { kind: "document", officeOnly: boolean } | { kind: "skip", reason: string }}
 */
export function placementFor({ fileName, mimeType, bytes, folder }) {
  if (isVideo(fileName, mimeType)) return { kind: "skip", reason: "video — share it by Google Drive / Dropbox link" };
  if (typeof bytes === "number" && bytes > MAX_BYTES) return { kind: "skip", reason: "over 50 MB" };
  const bare = (fileName ?? "").replace(/^simpro-\d+-/i, "");
  const moneyName = MONEY_NAME.test(bare);
  if (isImage(fileName, mimeType) && !moneyName) return { kind: "photo" };
  return { kind: "document", officeOnly: documentHidden(fileName, mimeType, folder) };
}

/** Hidden from technicians unless plainly safe. Never "visible" for a money name. */
export function documentHidden(fileName, mimeType, folder) {
  const verdict = classifyByName(fileName, mimeType);
  if (verdict.decision === "OFFICE") return true;
  if (verdict.decision === "VISIBLE") return false; // CAD drawing
  if (folder === "plans") return false;
  return true;
}

export function sanitizeFilename(name) {
  return (name ?? "file").replace(/[^a-zA-Z0-9._-]/g, "_");
}

/** The storage path a copied file gets — the first sync's shape, so a re-run finds it. */
export function storagePathFor(jobId, fileId, fileName) {
  return `${jobId}/simpro-${fileId}-${sanitizeFilename(fileName)}`;
}

/** A job's state once its Simpro files are compared with the app. */
export function jobStatus({ inSimpro, copied, skipped }) {
  const wanted = inSimpro - skipped;
  if (inSimpro === 0) return "no files in Simpro";
  if (wanted <= 0) return "nothing to copy";
  if (copied >= wanted) return "complete";
  if (copied === 0) return "none copied";
  return "partly copied";
}

export function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(rows, columns) {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}
