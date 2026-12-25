import type { OpenNonJob, NonJobCode } from "./nonJobTime";

// Starting and ending non-job time (0145 — a draft, not applied yet), with the
// interlock: clocking on to non-job time clocks off any open job time at that
// SAME instant first (and a job clock-on closes non-job time — see
// TimeEntriesRepository.beforeClockIn). Everything goes through the outbox, so
// it works offline. Pure over its injected writers — tested without a phone.

export interface OpenWork {
  entryId: string;
  clockInIso: string;
}

export interface NonJobDeps {
  clockOffJob(input: { entryId: string; clockInIso: string; atIso: string }): Promise<unknown>;
  clockOnNonJob(input: { staffId: string; code: NonJobCode; atIso: string }): Promise<OpenNonJob>;
  clockOffNonJob(input: { entryId: string; clockInIso: string; atIso: string }): Promise<unknown>;
  remember(staffId: string, open: OpenNonJob): Promise<void>;
  forget(staffId: string): Promise<void>;
}

/** Clocks off open job time, then clocks on to non-job time, at `nowIso`. Returns the job entries closed. */
export async function startNonJobTime(
  deps: NonJobDeps,
  input: { staffId: string; code: NonJobCode; nowIso: string; openWork: readonly OpenWork[]; openNonJob: OpenNonJob | null }
): Promise<{ open: OpenNonJob; closedJobEntries: string[] }> {
  const closed: string[] = [];
  // Already on non-job time under another code: end it first (one open per person).
  if (input.openNonJob && Date.parse(input.openNonJob.clockInIso) < Date.parse(input.nowIso)) {
    await deps.clockOffNonJob({ entryId: input.openNonJob.id, clockInIso: input.openNonJob.clockInIso, atIso: input.nowIso });
  }
  for (const w of input.openWork) {
    if (!(Date.parse(w.clockInIso) < Date.parse(input.nowIso))) continue;
    await deps.clockOffJob({ entryId: w.entryId, clockInIso: w.clockInIso, atIso: input.nowIso });
    closed.push(w.entryId);
  }
  const open = await deps.clockOnNonJob({ staffId: input.staffId, code: input.code, atIso: input.nowIso });
  await deps.remember(input.staffId, open);
  return { open, closedJobEntries: closed };
}

export async function endNonJobTime(deps: NonJobDeps, input: { staffId: string; open: OpenNonJob; nowIso: string }): Promise<void> {
  await deps.clockOffNonJob({ entryId: input.open.id, clockInIso: input.open.clockInIso, atIso: input.nowIso });
  await deps.forget(input.staffId);
}
