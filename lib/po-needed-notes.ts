// "PO needed" on the schedule (Justin, 10 Dec 2026): "have PO required note
// pop up on scheduling screen under the 'done for the day' tick … in red so
// it's obvious to charge them & look for the notes". E.g. Angus, #857, 10 Dec:
// "Downpipe 90 was broken, PO needed / Material used …".
//
// A booking's day is flagged when ITS technician wrote a job note on that job,
// that Melbourne day (one of the booking's booked days — 0071/0079 rules via
// scheduleDays, never starts_at alone), whose text asks for a PO: "PO needed",
// "PO required", "need a PO", "purchase order required" … Any note source
// (day note, stage sign-off, repair report, a plain note) — technicians write
// it wherever they are.
//
// Pure, no I/O. Read in lib/po-needed-notes-data.ts (the schedule page,
// office/admin only). Display only: nothing is written.
import { dateKeyInBusinessTZ } from "./date";
import { scheduleDays } from "./scheduling";

export const PO_NEEDED = "PO needed";

/** The job_notes columns the read selects. Office/admin only (the board asks only for them). */
export const PO_NOTE_COLUMNS = "id, job_id, author_id, content, created_at";

/** The longest note text carried to the board (the hover card shows it). */
export const PO_NOTE_MAX = 400;

// "PO" / "P.O." / "purchase order", then (within a few words) needed /
// required / req'd …; or "need(s|ed) a PO" / "requires a PO". Whole words, so
// "repo", "possible", "deposit" never match.
const PO = String.raw`(?:p\.?\s?o\.?|purchase\s+order)`;
const NEED = String.raw`(?:needed|needs|required|requires|req'?d|reqd|wanted|to\s+be\s+raised|to\s+come|outstanding|pending)`;
const PO_THEN_NEED = new RegExp(String.raw`(?:^|[^a-z0-9])${PO}(?![a-z0-9])[^.\n]{0,25}?(?:^|[^a-z0-9])${NEED}(?![a-z0-9])`, "i");
const NEED_THEN_PO = new RegExp(String.raw`(?:^|[^a-z0-9])(?:need(?:s|ed)?|require(?:s|d)?|get|raise|chase)\s+(?:a\s+|an?\s+|the\s+|new\s+)*${PO}(?![a-z0-9])`, "i");

/** Whether a note's text asks for a PO from the builder. */
export function mentionsPoNeeded(text: string | null | undefined): boolean {
  if (!text) return false;
  return PO_THEN_NEED.test(text) || NEED_THEN_PO.test(text);
}

export interface PoNote {
  id: string;
  job_id: string | null;
  author_id: string | null;
  content: string | null;
  created_at: string | null;
}

export interface PoBooking {
  id: string;
  job_id: string;
  staff_id: string | null;
  starts_at: string;
  ends_at: string | null;
  daily: boolean;
}

/** One flagged day of a booking: the note (trimmed) and when it was written. */
export interface PoNeededDay {
  dateKey: string;
  noteId: string;
  text: string;
  at: string;
}

function instant(iso: string): number {
  return Date.parse(iso.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
}

function trimmed(text: string): string {
  const t = text.trim();
  return t.length > PO_NOTE_MAX ? `${t.slice(0, PO_NOTE_MAX - 1).trimEnd()}…` : t;
}

/**
 * Each booking's PO-needed days (booking id → days, in day order; the latest
 * such note that day). Only the booking's OWN technician's notes on its job
 * count; Unassigned bookings are never flagged. Bookings with none are left out.
 */
export function poNeededByBooking(bookings: readonly PoBooking[], notes: readonly PoNote[]): Record<string, PoNeededDay[]> {
  const latest = new Map<string, { note: PoNote; t: number }>();
  for (const n of notes) {
    if (!n.job_id || !n.author_id || !n.created_at || !mentionsPoNeeded(n.content)) continue;
    const t = instant(n.created_at);
    if (!Number.isFinite(t)) continue;
    const key = `${n.author_id}|${n.job_id}|${dateKeyInBusinessTZ(new Date(t))}`;
    const prev = latest.get(key);
    if (!prev || t > prev.t) latest.set(key, { note: n, t });
  }
  const out: Record<string, PoNeededDay[]> = {};
  if (latest.size === 0) return out;
  for (const b of bookings) {
    if (!b.staff_id) continue;
    const days = scheduleDays({ scheduled_start: b.starts_at, scheduled_end: b.ends_at, schedule_daily: b.daily });
    const hits: PoNeededDay[] = [];
    for (const d of days) {
      const hit = latest.get(`${b.staff_id}|${b.job_id}|${d.dateKey}`);
      if (hit) hits.push({ dateKey: d.dateKey, noteId: hit.note.id, text: trimmed(hit.note.content ?? ""), at: hit.note.created_at as string });
    }
    if (hits.length > 0) out[b.id] = hits;
  }
  return out;
}

/** The flag for one booking's placement on a day, or null. */
export function poNeededOn(map: Record<string, PoNeededDay[]> | null | undefined, bookingId: string, dateKey: string): PoNeededDay | null {
  return map?.[bookingId]?.find((d) => d.dateKey === dateKey) ?? null;
}
