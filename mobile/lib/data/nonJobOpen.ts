import type { Outbox } from "./outbox/outbox";
import { getMyOpenNonJob } from "./reads/nonJobTime";
import { forgetOpenNonJob, openNonJobToShow, recalledOpenNonJob, type OpenNonJob } from "../nonJobTime";

// The person's open non-job entry as the phone sees it (0145 — a draft, not
// applied yet): the mirror / server's, else one clocked on here whose insert is
// still queued (offline). Entries clocked off here are hidden until the sync
// catches up. Shared by My Jobs' button and the job clock-on interlock.

const clockedOffHere = new Set<string>();
const listeners = new Set<() => void>();

export function markNonJobClockedOff(entryId: string): void {
  clockedOffHere.add(entryId);
  for (const l of listeners) l();
}

export function onNonJobChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function notifyNonJobChanged(): void {
  for (const l of listeners) l();
}

export async function currentOpenNonJob(staffId: string, outbox: Outbox | null): Promise<OpenNonJob | null> {
  let read: OpenNonJob | null = null;
  try {
    read = await getMyOpenNonJob(staffId);
  } catch {
    read = null;
  }
  const remembered = await recalledOpenNonJob(staffId);
  const queued = remembered && outbox ? (await outbox.pendingInsertOpId("non_job_time", remembered.id)) !== null : false;
  // Synced (or refused) and no longer what the server says: forget it.
  if (remembered && !queued && read?.id !== remembered.id) await forgetOpenNonJob(staffId);
  return openNonJobToShow(read, remembered, queued, clockedOffHere);
}
