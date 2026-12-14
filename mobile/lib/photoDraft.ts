import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { cryptoIdGen } from "./data/ids";

// A camera photo that hasn't been saved yet (14 Dec 2026, "we are losing
// photos that the boys are taking").
//
// The timestamp camera used to hold the photo only in screen memory between
// the camera closing and Save on the stamp preview. Anything in that gap lost
// it for good — it is never written to the phone's camera roll:
//   - ✕ Close, Retake or the Android back button discarded it without asking;
//   - leaving the job screen, a phone call, or the OS killing the app in the
//     background dropped the preview;
//   - on Android the OS can kill the app WHILE the camera is open, and the
//     photo comes back to a fresh start that nobody was listening for
//     (expo-image-picker's getPendingResultAsync).
//
// Now the raw capture is copied to the app's documents folder the moment the
// camera returns, and remembered here per job until it is saved or the
// technician says to discard it. The Photos tab reopens it ("photo you hadn't
// saved"), and on Android the app picks up a camera result that came back to a
// restart. No native module.

const DRAFTS_KEY = "photo-drafts:v1";
const INTENT_KEY = "photo-camera-intent:v1";
export const DRAFT_DIR_NAME = "photo-drafts/";
const DRAFT_DIR = `${FileSystem.documentDirectory}${DRAFT_DIR_NAME}`;
/** A camera opened longer ago than this isn't waiting for its photo any more. */
export const INTENT_MAX_AGE_MS = 60 * 60 * 1000;

export type DraftPhotoType = "before" | "after" | "general";

export interface PhotoDraft {
  jobId: string;
  /** File name inside photo-drafts/ (iOS can move the app's folder on update, so never a full path). */
  file: string;
  capturedAt: string;
  coords: { lat: number; lng: number } | null;
  photoType: DraftPhotoType;
}

export interface CameraIntent {
  jobId: string;
  photoType: DraftPhotoType;
  at: number;
}

const TYPES: DraftPhotoType[] = ["before", "after", "general"];

function isType(v: unknown): v is DraftPhotoType {
  return typeof v === "string" && (TYPES as string[]).includes(v);
}

/** Stored drafts, keeping only well-formed ones. */
export function parseDrafts(raw: string | null): Record<string, PhotoDraft> {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object") return {};
  const out: Record<string, PhotoDraft> = {};
  for (const [jobId, v] of Object.entries(data as Record<string, unknown>)) {
    const d = v as Partial<PhotoDraft> | null;
    if (!d || typeof d.file !== "string" || !d.file || d.file.includes("/")) continue;
    if (typeof d.capturedAt !== "string" || Number.isNaN(Date.parse(d.capturedAt))) continue;
    const c = d.coords;
    const coords = c && typeof c.lat === "number" && typeof c.lng === "number" ? { lat: c.lat, lng: c.lng } : null;
    out[jobId] = { jobId, file: d.file, capturedAt: d.capturedAt, coords, photoType: isType(d.photoType) ? d.photoType : "general" };
  }
  return out;
}

/** A remembered camera opening, if it is recent enough to still be waiting for its photo. */
export function freshIntent(raw: string | null, now: number): CameraIntent | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<CameraIntent>;
    if (typeof v.jobId !== "string" || !v.jobId || typeof v.at !== "number") return null;
    // A clock that went backwards still counts as recent (keep the photo).
    if (now - v.at > INTENT_MAX_AGE_MS) return null;
    return { jobId: v.jobId, at: v.at, photoType: isType(v.photoType) ? v.photoType : "general" };
  } catch {
    return null;
  }
}

export function draftUri(d: Pick<PhotoDraft, "file">): string {
  return `${DRAFT_DIR}${d.file}`;
}

async function readDrafts(): Promise<Record<string, PhotoDraft>> {
  try {
    return parseDrafts(await AsyncStorage.getItem(DRAFTS_KEY));
  } catch {
    return {};
  }
}

async function writeDrafts(all: Record<string, PhotoDraft>): Promise<void> {
  await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify(all));
}

/** Remember the camera is about to open for this job (Android may restart the app while it is open). */
export async function rememberCameraIntent(jobId: string, photoType: DraftPhotoType): Promise<void> {
  try {
    await AsyncStorage.setItem(INTENT_KEY, JSON.stringify({ jobId, photoType, at: Date.now() }));
  } catch {
    // Best-effort: only the Android restart recovery needs it.
  }
}

export async function clearCameraIntent(): Promise<void> {
  try {
    await AsyncStorage.removeItem(INTENT_KEY);
  } catch {
    // ignore
  }
}

/** The camera opening a restarted app should finish, if any; cleared as it is read. */
export async function takeCameraIntent(): Promise<CameraIntent | null> {
  try {
    const raw = await AsyncStorage.getItem(INTENT_KEY);
    await AsyncStorage.removeItem(INTENT_KEY);
    return freshIntent(raw, Date.now());
  } catch {
    return null;
  }
}

/**
 * Copy a fresh camera capture somewhere the OS won't clear and remember it for
 * the job. Replaces an earlier unsaved photo for the same job only when the
 * caller has already dealt with it. Returns the draft (its file is the copy).
 */
export async function saveDraft(
  jobId: string,
  sourceUri: string,
  meta: { capturedAt: Date; coords: { lat: number; lng: number } | null; photoType: DraftPhotoType }
): Promise<PhotoDraft> {
  await FileSystem.makeDirectoryAsync(DRAFT_DIR, { intermediates: true }).catch(() => {});
  const file = `${cryptoIdGen.newId()}.jpg`;
  await FileSystem.copyAsync({ from: sourceUri, to: `${DRAFT_DIR}${file}` });
  const draft: PhotoDraft = { jobId, file, capturedAt: meta.capturedAt.toISOString(), coords: meta.coords, photoType: meta.photoType };
  const all = await readDrafts();
  const old = all[jobId];
  all[jobId] = draft;
  await writeDrafts(all);
  if (old && old.file !== file) await FileSystem.deleteAsync(draftUri(old), { idempotent: true }).catch(() => {});
  return draft;
}

/** Update the coordinates once the location fix arrives after the copy. */
export async function setDraftCoords(jobId: string, file: string, coords: { lat: number; lng: number } | null): Promise<void> {
  try {
    const all = await readDrafts();
    if (all[jobId]?.file !== file) return;
    all[jobId] = { ...all[jobId], coords };
    await writeDrafts(all);
  } catch {
    // The photo is kept either way; only the stamp's coordinates are at stake.
  }
}

/** This job's unsaved photo, if its file is still there. */
export async function loadDraft(jobId: string): Promise<PhotoDraft | null> {
  const all = await readDrafts();
  const d = all[jobId];
  if (!d) return null;
  try {
    const info = await FileSystem.getInfoAsync(draftUri(d));
    if (info.exists) return d;
  } catch {
    return d; // can't tell — keep it rather than forget a photo
  }
  delete all[jobId];
  await writeDrafts(all).catch(() => {});
  return null;
}

/** Forget a job's unsaved photo (saved, or discarded on purpose) and delete its copy. */
export async function clearDraft(jobId: string, file?: string): Promise<void> {
  try {
    const all = await readDrafts();
    const d = all[jobId];
    if (!d || (file && d.file !== file)) return;
    delete all[jobId];
    await writeDrafts(all);
    await FileSystem.deleteAsync(draftUri(d), { idempotent: true }).catch(() => {});
  } catch {
    // ignore — at worst a stale draft reopens and is discarded again
  }
}
