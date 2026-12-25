// Start / Finish on the Extra work screen (0144, draft) take the time OUT of
// the job clock — never counted twice. Pure: what to do to the clock, given
// what the person is clocked on to now. The writes are
// ExtraWorkRepository.start / finish; the outbox makes them durable.
//
//   Start  — clocked on to this job: clock off and clock on again at the SAME
//            instant, the new entry tagged with the extra work (and keeping the
//            stage's cost centre, so Finish can go back to it). Not clocked on:
//            clock on, tagged.
//   Finish — back to what they were on before Start (clock off + clock on at
//            the same instant, the stage's cost centre, no extra work), or, if
//            they weren't clocked on before Start, just clock off. If they have
//            since clocked off, or switched to something else, the clock is
//            left alone and only the finish time is recorded.
//
// No money.

/** The person's open work entry on this job (server row with queued changes laid over it). */
export interface OpenClock {
  id: string;
  clockInIso: string;
  costCenterId: string | null;
  /** The extra work it is tagged with (0144), when known. */
  extraWorkId?: string | null;
}

/** What Start did, remembered on the phone until Finish (lib/extraWorkMemory.ts). */
export interface StartMemory {
  /** The entry Start clocked on (tagged with the extra work). */
  timeEntryId: string;
  /** Clocked on to the job before Start? */
  wasClockedOn: boolean;
  /** The stage they were on before Start. */
  costCenterId: string | null;
}

export type StartPlan =
  | { kind: "already" }
  | { kind: "switch"; atIso: string; costCenterId: string | null }
  | { kind: "clock-on"; atIso: string };

export type FinishPlan =
  | { kind: "none"; atIso: string }
  | { kind: "clock-off"; atIso: string }
  | { kind: "switch-back"; atIso: string; costCenterId: string | null };

/** Never end an entry at or before its own start — the database refuses it (0051). */
function instantAfter(clockInIso: string, nowIso: string): string {
  const now = Date.parse(nowIso);
  const start = Date.parse(clockInIso);
  const at = Number.isFinite(start) && now <= start ? start + 1000 : now;
  return new Date(at).toISOString();
}

export function planExtraWorkStart(entryId: string, open: OpenClock | null, nowIso: string): StartPlan {
  if (open && open.extraWorkId === entryId) return { kind: "already" };
  if (open) return { kind: "switch", atIso: instantAfter(open.clockInIso, nowIso), costCenterId: open.costCenterId };
  return { kind: "clock-on", atIso: new Date(Date.parse(nowIso)).toISOString() };
}

export function planExtraWorkFinish(entryId: string, open: OpenClock | null, memory: StartMemory | null, nowIso: string): FinishPlan {
  const now = new Date(Date.parse(nowIso)).toISOString();
  if (!open) return { kind: "none", atIso: now };
  const onThisWork = open.extraWorkId === entryId || (!!memory && open.id === memory.timeEntryId);
  if (!onThisWork) return { kind: "none", atIso: now };
  const atIso = instantAfter(open.clockInIso, nowIso);
  if (memory && !memory.wasClockedOn) return { kind: "clock-off", atIso };
  // Memory lost (app reinstalled): go back to the stage — never stops a clock that
  // was running before Start; they can clock off themselves.
  return { kind: "switch-back", atIso, costCenterId: memory ? memory.costCenterId : open.costCenterId };
}
