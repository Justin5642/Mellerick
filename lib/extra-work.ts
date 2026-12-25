// Extra work (0144, a draft, not applied yet). Pure rules shared by the web and
// the phone — copied byte for byte from the first export below this header at
// mobile/lib/extraWork.ts (tests/unit/extra-work.test.ts pins it). Change this
// file first, then copy. Names, statuses, counts and times only — NO money:
// the phone runs this, and technicians never see a dollar figure.
//
// The crew never decide what to call it. Crew wording never says "variation"
// or "warranty" (pinned by the test); the office decides Charge / Variation /
// Warranty / rework / Absorb.

export type ExtraWorkStatus = "draft" | "waiting_ok" | "ok_given" | "ok_refused" | "sent" | "still_open";
export type ExtraWorkOutcome = "charge" | "variation" | "rework" | "absorb";

export const EXTRA_WORK_STATUSES: readonly ExtraWorkStatus[] = [
  "draft",
  "waiting_ok",
  "ok_given",
  "ok_refused",
  "sent",
  "still_open",
];
export const EXTRA_WORK_OUTCOMES: readonly ExtraWorkOutcome[] = ["charge", "variation", "rework", "absorb"];

export const EXTRA_WORK_NOTE_MAX = 2000;
export const EXTRA_WORK_REASON_MAX = 500;

/** The crew's rule, shown on the first screen. */
export const EXTRA_WORK_CREW_RULE =
  "Anything you do that isn't what you were sent to do — record it here. Before photo, a quick note, then the after photo. The office sorts out the rest.";

/** The crew's steps, one per screen. */
export type ExtraWorkStep = "before" | "note" | "work" | "after" | "materials" | "send";
export const EXTRA_WORK_STEPS: readonly ExtraWorkStep[] = ["before", "note", "work", "after", "materials", "send"];

export const EXTRA_WORK_STEP_TITLES: Record<ExtraWorkStep, string> = {
  before: "Before photo",
  note: "What needs doing?",
  work: "Do the work",
  after: "After photo",
  materials: "Materials used",
  send: "Send to the office",
};

/** Crew-facing words for each status. */
export const EXTRA_WORK_CREW_STATUS: Record<ExtraWorkStatus, string> = {
  draft: "Not sent yet",
  waiting_ok: "Do not start — waiting for the office",
  ok_given: "OK to go ahead",
  ok_refused: "Don't do this — the office said no",
  sent: "Sent to the office",
  still_open: "Sent — still open",
};

/** The banner while an OK is awaited. */
export const EXTRA_WORK_DO_NOT_START = "Do not start. Wait for the office to reply.";

/** Finish checks: an entry not yet sent blocks Finish for today and Job complete (never clock-off). */
export const EXTRA_WORK_UNSENT =
  "You have extra work that hasn't been sent to the office. Open Extra work and send it (or send it as still open) first.";

/** Office wording for each outcome. */
export const EXTRA_WORK_OUTCOME_LABEL: Record<ExtraWorkOutcome, string> = {
  charge: "Charge",
  variation: "Variation",
  rework: "Warranty / rework",
  absorb: "Absorb",
};

export interface ExtraWorkLike {
  id: string;
  job_id: string;
  raised_by: string | null;
  status: ExtraWorkStatus | string;
  outcome?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  sent_at?: string | null;
  ok_requested_at?: string | null;
  created_at: string;
}

/** Not yet sent to the office (draft, or an answered OK that hasn't been sent). */
export function isUnsent(e: Pick<ExtraWorkLike, "status" | "outcome">): boolean {
  if (e.outcome) return false;
  return e.status === "draft" || e.status === "ok_given";
}

/** The person's own entries on this job that would block Finish for today / Job complete. */
export function unsentEntries<T extends ExtraWorkLike>(entries: readonly T[], jobId: string, userId: string): T[] {
  return entries.filter((e) => e.job_id === jobId && e.raised_by === userId && isUnsent(e));
}

/** Blocks finishing? Returns the sentence, or null. */
export function extraWorkFinishProblem(entries: readonly ExtraWorkLike[], jobId: string, userId: string): string | null {
  return unsentEntries(entries, jobId, userId).length > 0 ? EXTRA_WORK_UNSENT : null;
}

/** Work must wait (OK asked for and not given). */
export function mustNotStart(e: Pick<ExtraWorkLike, "status">): boolean {
  return e.status === "waiting_ok" || e.status === "ok_refused";
}

/** Waiting for the office's decision (sent, nothing decided). */
export function awaitingDecision(e: Pick<ExtraWorkLike, "status" | "outcome">): boolean {
  return !e.outcome && (e.status === "sent" || e.status === "still_open");
}

/** Problem with sending as "still open", or null. */
export function stillOpenProblem(reason: string | null | undefined): string | null {
  const r = (reason ?? "").trim();
  if (!r) return "Say why it's still open — e.g. waiting on a part.";
  if (r.length > EXTRA_WORK_REASON_MAX) return `Keep it under ${EXTRA_WORK_REASON_MAX} characters.`;
  return null;
}

/** Problem with the note, or null. */
export function noteProblem(note: string | null | undefined): string | null {
  const n = (note ?? "").trim();
  if (!n) return "Say what needs doing — a few words or a voice note.";
  if (n.length > EXTRA_WORK_NOTE_MAX) return `Keep it under ${EXTRA_WORK_NOTE_MAX} characters.`;
  return null;
}

/** Hours between start and finish (null if either is missing or out of order). */
export function extraWorkHours(e: Pick<ExtraWorkLike, "started_at" | "finished_at">): number | null {
  if (!e.started_at || !e.finished_at) return null;
  const ms = Date.parse(e.finished_at) - Date.parse(e.started_at);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.round((ms / 3_600_000) * 100) / 100;
}

/** Monday–Friday working days strictly between two instants (Melbourne days are close enough here). */
function workingDaysBetween(fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  let days = 0;
  const d = new Date(fromMs);
  d.setUTCHours(0, 0, 0, 0);
  const end = new Date(toMs);
  end.setUTCHours(0, 0, 0, 0);
  while (d.getTime() < end.getTime()) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) days += 1;
  }
  return days;
}

/** In the office queue for more than one working day (highlight it). */
export function isOverdue(e: Pick<ExtraWorkLike, "status" | "outcome" | "sent_at" | "created_at">, nowMs: number): boolean {
  if (!awaitingDecision(e)) return false;
  const from = Date.parse(e.sent_at ?? e.created_at);
  if (!Number.isFinite(from)) return false;
  return workingDaysBetween(from, nowMs) > 1;
}

/** Office queue order: OK requests first, then overdue, then oldest first. */
export function queueOrder<T extends ExtraWorkLike>(entries: readonly T[], nowMs: number): T[] {
  const rank = (e: T) => (e.status === "waiting_ok" ? 0 : isOverdue(e, nowMs) ? 1 : 2);
  return [...entries].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    return Date.parse(a.sent_at ?? a.created_at) - Date.parse(b.sent_at ?? b.created_at);
  });
}

/** Errors from 0144 → fixed sentences. */
export function extraWorkSqlSentence(code: string | null | undefined): string | null {
  switch (code) {
    case "MJ160":
      return "Only the office can decide what happens to extra work.";
    case "MJ161":
      return "This extra work has already been dealt with.";
    case "MJ162":
      return "The crew haven't sent this extra work yet.";
    case "MJ163":
      return "Enter the amount to charge.";
    case "MJ164":
      return "Say why this isn't being charged.";
    case "MJ165":
      return "Pick Charge, Variation, Warranty / rework or Absorb.";
    case "MJ166":
      return "Describe the work.";
    case "MJ167":
      return "That extra work entry wasn't found.";
    case "MJ170":
      return "A new extra work entry starts as a draft.";
    case "MJ171":
      return "The office has already dealt with this extra work.";
    case "MJ172":
      return "Only the office can answer an OK request.";
    case "MJ173":
      return "Wait for the office to answer before carrying on.";
    default:
      return null;
  }
}

/** A database without 0144 (table or column missing). */
export function isExtraWorkNotSwitchedOn(err: { code?: string | null } | null | undefined): boolean {
  const c = err?.code ?? "";
  return c === "42P01" || c === "PGRST205" || c === "42703" || c === "PGRST204" || c === "42883" || c === "PGRST202";
}
