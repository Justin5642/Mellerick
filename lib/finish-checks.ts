// What must be in before a technician finishes (Justin's notebook, 8 Dec 2026).
// Pure rules shared by the web and the phone — copied byte for byte from the
// first import below this header at mobile/lib/finishChecks.ts
// (tests/unit/finish-checks.test.ts pins it). Change this file first, then
// copy. Names, days and counts only — no money.
//
// 1. Camera inspections: "Finish for today" and "Stage / job complete" on a
//    camera inspection stage (its PO line or company cost centre is named
//    "Camera …") need the camera report in the job's Camera Inspections
//    folder, uploaded today. Clocking off still works (with a warning).
// 2. Repair visits (0140, a draft): finishing a booking the office ticked "Repair", or
//    time clocked on a stage already finished ("Back for repairs"), needs a
//    note of what was fixed and at least one photo taken today.

import { dateKeyInBusinessTZ } from "./date";
import { occupiesDay } from "./scheduling";

export const CAMERA_REPORT_FOLDER = "camera_inspections";

export const CAMERA_REPORT_NEEDED =
  "Upload the camera inspection report first — Documents → Camera Inspections. Then finish.";
export const CAMERA_REPORT_CLOCK_OFF_WARNING =
  "No camera inspection report has been uploaded today. Upload it to Documents → Camera Inspections before you leave.";

/** A stage (PO line) as these checks need it: its name and its company cost centre's name. */
export interface FinishStage {
  id: string;
  name: string | null;
  companyName?: string | null;
}

/** "Camera Inspection", "CCTV camera" … */
export function isCameraStage(s: Pick<FinishStage, "name" | "companyName">): boolean {
  return /camera/i.test(s.name ?? "") || /camera/i.test(s.companyName ?? "");
}

/** The camera inspection stages among these ids (unknown ids are skipped). */
export function cameraStagesAmong(stages: readonly FinishStage[], ids: readonly (string | null | undefined)[]): FinishStage[] {
  const wanted = new Set(ids.filter((v): v is string => !!v));
  return stages.filter((s) => wanted.has(s.id) && isCameraStage(s));
}

/** A document in the job's Camera Inspections folder, uploaded on this Melbourne day. */
export function hasCameraReportOn(docs: readonly { folder: string | null; created_at: string }[], dayKey: string): boolean {
  return docs.some((d) => d.folder === CAMERA_REPORT_FOLDER && dateKeyInBusinessTZ(d.created_at) === dayKey);
}

export const REPAIR_NOTE_MIN = 10;

/** A booking as the repair check needs it. */
export interface RepairBooking {
  starts_at: string;
  ends_at: string | null;
  daily: boolean;
  is_repair?: boolean | null;
}

/** One of their own bookings occupying this day is a repair visit (0140, a draft). */
export function repairBookedOn(myBookings: readonly RepairBooking[] | null | undefined, dayKey: string): boolean {
  return (myBookings ?? []).some(
    (b) =>
      b.is_repair === true &&
      occupiesDay({ scheduled_start: b.starts_at, scheduled_end: b.ends_at, schedule_daily: b.daily }, dayKey),
  );
}

/** Time on a stage already finished is repairs ("Back for repairs"). */
export function clockedOnFinishedStage(
  openEntryCostCentreId: string | null | undefined,
  stages: readonly { id: string; completed_at?: string | null }[],
): boolean {
  if (!openEntryCostCentreId) return false;
  return stages.some((s) => s.id === openEntryCostCentreId && !!s.completed_at);
}

/** What's missing from a repair report, or null when it can go. */
export function repairReportProblem(input: { note: string | null | undefined; photosToday: number }): string | null {
  const note = (input.note ?? "").trim();
  if (note.length < REPAIR_NOTE_MIN) return "Write what you repaired — a sentence or two.";
  if (input.photosToday < 1) return "Take at least one photo of the repair first (Photos tab — Repairs folder).";
  return null;
}

/** The job_notes source of a repair report. */
export const REPAIR_REPORT_SOURCE = "repair_report";

/** The note's text. */
export function repairReportNote(note: string): string {
  return `Repair completed: ${note.trim()}`;
}
