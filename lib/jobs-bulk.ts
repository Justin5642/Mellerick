// Bulk status / priority on the Jobs list (second UX review, Dec 2026).
// Office and admin only — the same people who can change a job's Status card.
//
// Completed is left out on purpose: completing a job by hand asks about its
// open stages first (components/job/job-overview.tsx), one job at a time.
// Assigning technicians is left out too: an assignment makes a booking on the
// schedule (job_assignments_to_bookings), which belongs on the Schedule.

import type { JOB_PRIORITIES } from "@/lib/jobs-list";

export const BULK_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "scheduled", label: "Scheduled" },
  { value: "in_progress", label: "In progress" },
  { value: "on_hold", label: "On hold" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export const BULK_PRIORITIES: { value: (typeof JOB_PRIORITIES)[number]; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

export type BulkStatus = (typeof BULK_STATUSES)[number]["value"];

export type BulkResult = { ok: true; calendarSynced: boolean } | { ok: false };

/** "Change 3 jobs to On hold?" — and a stronger word for cancelling. */
export function bulkConfirmText(count: number, field: "status" | "priority", label: string): string {
  const jobs = `${count} job${count === 1 ? "" : "s"}`;
  if (field === "status" && label === "Cancelled") {
    return `Cancel ${jobs}?\nTheir Google Calendar events are removed. You can change the status back afterwards.`;
  }
  return `Change ${jobs} to ${label}?`;
}

/** One line for the toast: how many changed, how many didn't, and calendar misses. */
export function summariseBulk(results: readonly BulkResult[]): { tone: "success" | "warning" | "error"; text: string } {
  const done = results.filter((r): r is { ok: true; calendarSynced: boolean } => r.ok);
  const failed = results.length - done.length;
  const noCalendar = done.filter((r) => !r.calendarSynced).length;
  const n = (k: number) => `${k} job${k === 1 ? "" : "s"}`;
  if (done.length === 0) return { tone: "error", text: `No jobs were changed. Try again.` };
  const parts = [`Updated ${n(done.length)}`];
  if (failed > 0) parts.push(`${n(failed)} couldn't be changed`);
  if (noCalendar > 0) parts.push(`Google Calendar not updated for ${n(noCalendar)}`);
  return { tone: failed > 0 || noCalendar > 0 ? "warning" : "success", text: parts.join(" · ") };
}
