// Return visit requests (Justin, 4 Dec 2026; migration 0138, a draft until
// applied): a technician finishing for the day tells the office someone needs
// to go back to the site. Pure rules shared by the web and the phone — copied
// byte for byte below this header at mobile/lib/returnVisit.ts
// (tests/unit/return-visit.test.ts). Change this file first, then copy.
// No money: reasons, a day, a note.

export const RETURN_REASONS = ["not_finished", "waiting_materials", "inspection", "weather", "other"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  not_finished: "Not finished",
  waiting_materials: "Waiting on materials",
  inspection: "Inspection / test to do",
  weather: "Weather stopped work",
  other: "Other",
};

export const RETURN_NOTE_MAX = 500;

export type ReturnStatus = "open" | "booked" | "dismissed";

export interface ReturnRequestInput {
  reason: ReturnReason;
  /** YYYY-MM-DD, or null = not sure. */
  wantedOn: string | null;
  note: string | null;
  /** 0140, a draft: repair work the builder must issue a PO for before it's done. */
  poNeeded: boolean;
}

export type ReturnValidation = ({ ok: true } & ReturnRequestInput) | { ok: false; error: string };

export function isReturnReason(v: unknown): v is ReturnReason {
  return typeof v === "string" && (RETURN_REASONS as readonly string[]).includes(v);
}

function isDateKey(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** The phone's form and the route both check with this; the words are shown as they are. */
export function validateReturnRequest(input: { reason: unknown; wantedOn?: unknown; note?: unknown; poNeeded?: unknown }): ReturnValidation {
  if (!isReturnReason(input.reason)) return { ok: false, error: "Pick why someone needs to come back." };
  const noteRaw = typeof input.note === "string" ? input.note.trim() : "";
  if (noteRaw.length > RETURN_NOTE_MAX) return { ok: false, error: `Keep the note under ${RETURN_NOTE_MAX} characters.` };
  if (input.reason === "other" && !noteRaw) return { ok: false, error: "Say what's needed for Other." };
  let wantedOn: string | null = null;
  if (input.wantedOn !== undefined && input.wantedOn !== null && input.wantedOn !== "") {
    if (typeof input.wantedOn !== "string" || !isDateKey(input.wantedOn)) return { ok: false, error: "Pick a day, or Not sure." };
    wantedOn = input.wantedOn;
  }
  return { ok: true, reason: input.reason, wantedOn, note: noteRaw || null, poNeeded: input.poNeeded === true };
}

/** Next working day after `todayKey` (Mon–Fri), the form's default. */
export function nextWorkingDay(todayKey: string): string {
  const d = new Date(`${todayKey}T00:00:00Z`);
  do {
    d.setUTCDate(d.getUTCDate() + 1);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri 5 Dec", or "Not sure". */
export function wantedOnLabel(wantedOn: string | null): string {
  if (!wantedOn || !isDateKey(wantedOn)) return "Not sure";
  const d = new Date(`${wantedOn}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** One line for a list or a push: "Not finished · Fri 5 Dec — Hook-up left". */
export function returnRequestSummary(r: { reason: string; wanted_on: string | null; note: string | null; po_needed?: boolean | null }): string {
  const label = isReturnReason(r.reason) ? RETURN_REASON_LABELS[r.reason] : "Return visit";
  const note = r.note?.trim() ? ` — ${r.note.trim()}` : "";
  const po = r.po_needed ? `${PO_NEEDED_LABEL} · ` : "";
  return `${po}${label} · ${wantedOnLabel(r.wanted_on)}${note}`;
}

/** The tick box and the office's tag (0140). */
export const PO_NEEDED_LABEL = "Repair — PO needed from builder";

/** 0140 not applied: no po_needed / po_received_at columns. */
export function isMissingReturnPoColumn(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

/** A missing 0138 table (0138 is a draft until applied). */
export function isMissingReturnTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}
