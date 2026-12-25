import { mustNotStart, type ExtraWorkStep } from "./extraWork";

// Which step of the Extra work flow to open on (0144, draft): a new entry
// starts at the before photo; an unsent one picks up where it was left. Pure;
// tested in extraWorkFlow.test.ts. No money.

export interface FlowEntry {
  status: string;
  note: string | null;
  started_at: string | null;
  finished_at: string | null;
}

/** Sent (or still open) — the crew are done with it. */
export function isSentToOffice(status: string): boolean {
  return status === "sent" || status === "still_open";
}

export function resumeStep(entry: FlowEntry | null, photoTypes: readonly string[]): ExtraWorkStep {
  if (!entry) return "before";
  if (isSentToOffice(entry.status)) return "send";
  if (!entry.note?.trim()) return photoTypes.includes("before") ? "note" : "before";
  if (mustNotStart(entry)) return "work";
  if (!entry.finished_at) return "work";
  if (!photoTypes.includes("after")) return "after";
  return "materials";
}

/** Start shown? Not while an OK is awaited or refused, and only once. */
export function canStart(entry: FlowEntry | null): boolean {
  return !!entry && !mustNotStart(entry) && !entry.started_at && !isSentToOffice(entry.status);
}

/** Finish shown? Started and not finished. */
export function canFinish(entry: FlowEntry | null): boolean {
  return !!entry && !!entry.started_at && !entry.finished_at;
}

/** A quantity typed on the materials step: a positive number, or null. */
export function parseQuantity(text: string): number | null {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) / 100 : null;
}
