// File names for downloading a job's photos (web Photos tab): one photo, or a
// folder's photos as a zip (Emma, 1 Dec 2026 — R1 / R2 inspection photos).

import { photoExtension } from "@/lib/job-report";

/** Melbourne date of a timestamp as YYYY-MM-DD. */
function melbourneDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "undated";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Safe file-name fragment: letters, digits, dashes. */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export interface DownloadablePhoto {
  id: string;
  storage_path: string;
  created_at: string;
}

/**
 * One name per photo, unique within the list: `job-123-2026-11-30-1.jpg`.
 * Numbered per day in time order, so the zip sorts the way they were taken.
 */
export function photoFileNames(jobNumber: number | null | undefined, photos: DownloadablePhoto[]): Map<string, string> {
  const prefix = jobNumber ? `job-${jobNumber}` : "job";
  const sorted = [...photos].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const perDay = new Map<string, number>();
  const out = new Map<string, string>();
  for (const p of sorted) {
    const day = melbourneDay(p.created_at);
    const n = (perDay.get(day) ?? 0) + 1;
    perDay.set(day, n);
    const ext = photoExtension(p.storage_path) || "jpg";
    out.set(p.id, `${prefix}-${day}-${n}.${ext}`);
  }
  return out;
}

/** The zip's name: `job-123-r1-photos.zip`, or `job-123-photos.zip` for every folder. */
export function photoZipName(jobNumber: number | null | undefined, folderLabel: string | null): string {
  const prefix = jobNumber ? `job-${jobNumber}` : "job";
  const folder = folderLabel ? `-${slug(folderLabel)}` : "";
  return `${prefix}${folder}-photos.zip`;
}
