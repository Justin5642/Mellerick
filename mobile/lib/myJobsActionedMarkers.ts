import AsyncStorage from "@react-native-async-storage/async-storage";
import type { JobAction } from "./myJobsActioned";

// "Finish for today" / "Stage or job complete" done on THIS phone, remembered
// so My Jobs drops the job at once (lib/myJobsActioned.ts) — the note the
// action writes goes through the outbox and may not be in the mirror, or on
// the server, for a while (no signal). One AsyncStorage key per user:
// { [jobId]: ISO time of the action }.
//
// The time is only ever compared with booking DAYS and clock-on times, never
// with a later "now" — except for pruning (older than PRUNE_DAYS), where a
// clock jump only keeps or drops a marker the synced note replaces anyway.
// A convenience on top of the synced notes: unreadable storage = no markers.

const KEY = "myJobsActioned:";
export const PRUNE_DAYS = 14;

type Markers = Record<string, string>;

/** Markers younger than PRUNE_DAYS (an unparseable time is dropped). */
export function pruneMarkers(markers: Markers, nowMs: number): Markers {
  const out: Markers = {};
  const cutoff = nowMs - PRUNE_DAYS * 86_400_000;
  for (const [jobId, at] of Object.entries(markers)) {
    const t = Date.parse(at);
    if (typeof at === "string" && Number.isFinite(t) && t >= cutoff) out[jobId] = at;
  }
  return out;
}

async function read(userId: string): Promise<Markers> {
  const raw = await AsyncStorage.getItem(KEY + userId);
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Markers) : {};
}

/** Remember that this user actioned this job now. Best-effort, never throws. */
export async function rememberJobActioned(userId: string, jobId: string, atIso: string = new Date().toISOString()): Promise<void> {
  try {
    const markers = pruneMarkers(await read(userId), Date.now());
    markers[jobId] = atIso;
    await AsyncStorage.setItem(KEY + userId, JSON.stringify(markers));
  } catch {
    // The synced note still takes the job off once it is in the mirror.
  }
}

/** This user's recent actions on this phone, as the rule takes them. Never throws. */
export async function actionedMarkers(userId: string): Promise<JobAction[]> {
  try {
    const all = await read(userId);
    const kept = pruneMarkers(all, Date.now());
    if (Object.keys(kept).length !== Object.keys(all).length) {
      await AsyncStorage.setItem(KEY + userId, JSON.stringify(kept));
    }
    return Object.entries(kept).map(([job_id, at]) => ({ job_id, at }));
  } catch {
    return [];
  }
}
