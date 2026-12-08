import { useCallback } from "react";
import { useDataLayer } from "../DataProvider";
import { useFlush } from "./useFlush";
import { persistOutboxAttachmentFromBase64 } from "../attachments";
import { getOpenWorkEntryOnJob } from "../reads/clock";
import { currentFix } from "../../clockFix";
import type { StageSignOff } from "../repositories/signature";
import { rememberJobActioned } from "../../myJobsActionedMarkers";

// Write-side hook for customer sign-off / job completion. Persists the signature
// PNG (base64 from the canvas) to durable storage, enqueues the compound
// job-completion write, clocks the person signing off out of the job if they
// are still on the clock there, then flushes.
export interface Signoff {
  ready: boolean;
  signOff(input: {
    jobId: string;
    uploadedBy: string;
    signerName: string;
    signatureBase64: string;
    signedOffDate: string;
    /** Per-stage completion (22 Nov 2026); absent = the whole job, as before. */
    stages?: StageSignOff;
  }): Promise<{ photoId: string; storagePath: string; clockedOut: boolean; synced: boolean }>;
  /** End of a day on a multi-day job: a note and clock off. Job stays open; no stage closes (pass stages: []). */
  finishForToday(input: {
    jobId: string;
    staffId: string;
    note: string;
    stages: { id: string; name: string }[];
    /** "Someone needs to come back" — sent to the office (0138, a draft until applied). */
    returnVisit?: { reason: string; wantedOn: string | null; note: string | null; poNeeded?: boolean } | null;
  }): Promise<{ clockedOut: boolean; synced: boolean }>;
  /** Customer not on site: the technician completes the job, no signature. */
  completeAsTechnician(input: {
    jobId: string;
    staffId: string;
    technicianName: string | null;
    signedOffDate: string;
    stages?: StageSignOff;
  }): Promise<{ clockedOut: boolean; synced: boolean }>;
}

export function useSignoff(): Signoff {
  const layer = useDataLayer();
  const flush = useFlush();

  // The job is finished, so the clock stops with it (31 Oct 2026). Before
  // this, a sign-off left the entry running; on the day's last job tracking
  // also switched off, so nothing ever closed it. Only the signer's own
  // entry: the rest of the crew clock off themselves (or leave site). A
  // failed lookup must not undo a sign-off that is already queued.
  const clockOutOfJob = useCallback(async (staffId: string, jobId: string): Promise<boolean> => {
    if (!layer) return false;
    try {
      const open = await getOpenWorkEntryOnJob(staffId, jobId);
      if (!open) return false;
      await layer.timeEntries.clockOut({ entryId: open.id, clockInIso: open.clockInIso, fix: await currentFix(3000) });
      return true;
    } catch (e) {
      console.warn("[signoff] could not clock out after sign-off:", e);
      return false;
    }
  }, [layer]);

  const signOff = useCallback<Signoff["signOff"]>(async (input) => {
    if (!layer) throw new Error("Data layer not ready");
    const localUri = await persistOutboxAttachmentFromBase64(input.signatureBase64, "png");
    const { photoId, storagePath } = await layer.signature.signOff({
      jobId: input.jobId,
      uploadedBy: input.uploadedBy,
      signerName: input.signerName,
      localUri,
      signedOffDate: input.signedOffDate,
      stages: input.stages,
    });
    // Off My Jobs at once (lib/myJobsActioned.ts), before the queued writes sync.
    await rememberJobActioned(input.uploadedBy, input.jobId);
    const clockedOut = await clockOutOfJob(input.uploadedBy, input.jobId);
    return { photoId, storagePath, clockedOut, synced: await flush() };
  }, [layer, flush, clockOutOfJob]);

  const completeAsTechnician = useCallback<Signoff["completeAsTechnician"]>(async (input) => {
    if (!layer) throw new Error("Data layer not ready");
    await layer.signature.completeAsTechnician({
      jobId: input.jobId,
      technicianName: input.technicianName,
      signedOffDate: input.signedOffDate,
      stages: input.stages,
      authorId: input.staffId,
    });
    await rememberJobActioned(input.staffId, input.jobId);
    const clockedOut = await clockOutOfJob(input.staffId, input.jobId);
    return { clockedOut, synced: await flush() };
  }, [layer, flush, clockOutOfJob]);

  const finishForToday = useCallback<Signoff["finishForToday"]>(async (input) => {
    if (!layer) throw new Error("Data layer not ready");
    await layer.signature.finishForToday({
      jobId: input.jobId,
      authorId: input.staffId,
      date: new Date().toLocaleDateString("en-AU"),
      note: input.note,
      stages: input.stages,
      returnVisit: input.returnVisit ?? null,
    });
    await rememberJobActioned(input.staffId, input.jobId);
    const clockedOut = await clockOutOfJob(input.staffId, input.jobId);
    return { clockedOut, synced: await flush() };
  }, [layer, flush, clockOutOfJob]);

  return { ready: !!layer, signOff, completeAsTechnician, finishForToday };
}
