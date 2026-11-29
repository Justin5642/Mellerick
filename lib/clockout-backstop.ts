// Clock-out backstop (29 Nov 2026): the sign-outs nobody fixed.
//
// Justin: every technician signs out at the end of each working day. The phone
// already asks at 17:00 and 19:00 ("Still clocked on — clock off now?",
// mobile/lib/dwellPrompt.ts); this is the morning-after net for the ones that
// slipped through. Pure — the reads are in lib/clockout-backstop-data.ts.
//
// An UNFIXED SIGN-OUT is a WORK time entry with no clock-off whose clock-on was
// on a Melbourne day before today (looked back at most BACKSTOP_LOOKBACK_DAYS).
// One item per entry. "Booked yesterday, not signed off" (the dashboard's
// "Needs a look from yesterday") is about JOBS, not sign-outs, and stays on the
// dashboard; a booked day with a clock-on and no clock-off is already an open
// entry, so it is covered here.
//
// Left out:
//   • travel entries (only work time is a sign-out);
//   • inactive staff;
//   • staff the phone's own prompts leave alone (mobile/lib/clockPromptContext.ts
//     `promptsEnabled`): profiles.auto_clock false, or a non-technician role
//     without auto_clock true — the same per-person switch;
//   • a day the person had full-day leave (lib/staff-leave.ts day rules).
//
// Hours and names only — never a rate or an amount.

import { dateKeyInBusinessTZ, formatTime, shiftDateKey } from "./date";
import { leaveDateLabel, leaveDays, type ScheduleLeave } from "./staff-leave";
import { escapeHtml } from "./html";

export const BACKSTOP_LOOKBACK_DAYS = 14;
/** Columns read from time_entries — named, never `*` (rate_override is money). */
export const BACKSTOP_ENTRY_COLUMNS = "id, job_id, staff_id, clock_in, clock_out, entry_type";
export const BACKSTOP_NOTIFICATION_TYPE = "clockout_backstop";

export interface BackstopEntry {
  id: string;
  job_id: string;
  staff_id: string;
  clock_in: string;
  clock_out: string | null;
  entry_type: string | null;
}

export interface BackstopStaff {
  id: string;
  full_name: string | null;
  role: string | null;
  is_active: boolean | null;
  auto_clock?: boolean | null;
}

export interface BackstopJob {
  id: string;
  job_number: number | string | null;
  title: string | null;
}

export interface UnfixedSignOut {
  timeEntryId: string;
  staffId: string;
  staffName: string;
  jobId: string;
  jobNumber: string | null;
  jobTitle: string | null;
  /** Melbourne "YYYY-MM-DD" of the clock-on. */
  dayKey: string;
  clockIn: string;
}

/** The phone's own rule for who gets clock prompts (mobile/lib/clockPromptContext.ts). */
export function backstopApplies(role: string | null | undefined, autoClock: boolean | null | undefined): boolean {
  if (autoClock === false) return false;
  if (autoClock !== true && role != null && role !== "technician") return false;
  return true;
}

/** First Melbourne day looked at for a morning run on `todayKey`. */
export function backstopFromKey(todayKey: string, lookbackDays = BACKSTOP_LOOKBACK_DAYS): string {
  return shiftDateKey(todayKey, -lookbackDays);
}

export function unfixedSignOuts(input: {
  entries: readonly BackstopEntry[];
  staff: readonly BackstopStaff[];
  jobs: readonly BackstopJob[];
  leave?: readonly ScheduleLeave[];
  todayKey: string;
  lookbackDays?: number;
}): UnfixedSignOut[] {
  const fromKey = backstopFromKey(input.todayKey, input.lookbackDays);
  const staff = new Map(input.staff.map((s) => [s.id, s]));
  const jobs = new Map(input.jobs.map((j) => [j.id, j]));

  // staff id → full-day leave day keys
  const fullDayLeave = new Map<string, Set<string>>();
  for (const l of input.leave ?? []) {
    for (const day of leaveDays(l)) {
      if (!day.fullDay) continue;
      let set = fullDayLeave.get(l.staff_id);
      if (!set) fullDayLeave.set(l.staff_id, (set = new Set()));
      set.add(day.dateKey);
    }
  }

  const out: UnfixedSignOut[] = [];
  for (const e of input.entries) {
    if (e.clock_out != null) continue;
    if ((e.entry_type ?? "work") !== "work") continue;
    const t = Date.parse(e.clock_in);
    if (!Number.isFinite(t)) continue;
    const dayKey = dateKeyInBusinessTZ(new Date(t));
    if (dayKey >= input.todayKey || dayKey < fromKey) continue;
    const person = staff.get(e.staff_id);
    if (!person || person.is_active === false) continue;
    if (!backstopApplies(person.role, person.auto_clock)) continue;
    if (fullDayLeave.get(e.staff_id)?.has(dayKey)) continue;
    const job = jobs.get(e.job_id);
    out.push({
      timeEntryId: e.id,
      staffId: e.staff_id,
      staffName: person.full_name?.trim() || "Unnamed",
      jobId: e.job_id,
      jobNumber: job?.job_number != null ? String(job.job_number) : null,
      jobTitle: job?.title ?? null,
      dayKey,
      clockIn: new Date(t).toISOString(),
    });
  }
  return out.sort((a, b) => a.clockIn.localeCompare(b.clockIn) || a.staffName.localeCompare(b.staffName));
}

/** "#2594 Templestowe" — or just one of them, or "a job". */
export function jobLabel(item: Pick<UnfixedSignOut, "jobNumber" | "jobTitle">): string {
  const parts = [item.jobNumber ? `#${item.jobNumber}` : null, item.jobTitle?.trim() || null].filter(Boolean);
  return parts.length ? parts.join(" ") : "a job";
}

/** "yesterday" or "on Tue 24 Nov". */
export function dayPhrase(dayKey: string, todayKey: string): string {
  return dayKey === shiftDateKey(todayKey, -1) ? "yesterday" : `on ${leaveDateLabel(dayKey)}`;
}

/** Items grouped by technician, each list oldest first; groups in first-item order. */
export function groupByStaff(items: readonly UnfixedSignOut[]): { staffId: string; staffName: string; items: UnfixedSignOut[] }[] {
  const groups = new Map<string, { staffId: string; staffName: string; items: UnfixedSignOut[] }>();
  for (const it of items) {
    let g = groups.get(it.staffId);
    if (!g) groups.set(it.staffId, (g = { staffId: it.staffId, staffName: it.staffName, items: [] }));
    g.items.push(it);
  }
  return [...groups.values()];
}

export interface BackstopPush {
  title: string;
  body: string;
  data: { type: typeof BACKSTOP_NOTIFICATION_TYPE; jobId: string; timeEntryId: string };
}

/** The one morning push for one technician's items (oldest first). Null for none. */
export function backstopPush(items: readonly UnfixedSignOut[], todayKey: string): BackstopPush | null {
  if (items.length === 0) return null;
  const first = items[0];
  const days = new Set(items.map((i) => i.dayKey));
  const title =
    days.size === 1
      ? `You didn't sign out ${dayPhrase(first.dayKey, todayKey)}`
      : `You haven't signed out since ${leaveDateLabel(first.dayKey)}`;
  const jobIds = new Set(items.map((i) => i.jobId));
  const body = jobIds.size === 1 ? `${jobLabel(first)} — fix your hours` : `${items.length} jobs — fix your hours`;
  return { title, body, data: { type: BACKSTOP_NOTIFICATION_TYPE, jobId: first.jobId, timeEntryId: first.timeEntryId } };
}

/** The web job page's Time tab. */
export function jobTimeLink(appUrl: string, jobId: string): string {
  return `${appUrl}/dashboard/jobs/${jobId}?tab=time`;
}

/** The 7 am admin email. Nothing to report → null (no email). */
export function buildBackstopEmail(items: readonly UnfixedSignOut[], appUrl: string): { subject: string; html: string; text: string } | null {
  if (items.length === 0) return null;
  const people = groupByStaff(items);
  const subject = `${items.length} sign-out${items.length === 1 ? "" : "s"} not fixed — ${people.length} technician${people.length === 1 ? "" : "s"} still clocked on`;
  const line = (i: UnfixedSignOut) => `${leaveDateLabel(i.dayKey)}, clocked on ${formatTime(i.clockIn)} — ${jobLabel(i)}`;

  const text = [
    "STILL CLOCKED ON FROM A PREVIOUS DAY",
    "",
    ...people.flatMap((p) => [p.staffName, ...p.items.map((i) => `  - ${line(i)}: ${jobTimeLink(appUrl, i.jobId)}`), ""]),
    `Fix the hours on each job's Time tab. Dashboard: ${appUrl}/dashboard`,
  ]
    .join("\n")
    .trim();

  const html = `<div style="font-family:Arial,sans-serif;color:#1e293b;max-width:640px;">
<h2 style="margin:0 0 4px;">Still clocked on from a previous day</h2>
<p style="font-size:14px;margin:0 0 12px;">These technicians didn't sign out. Fix the hours on each job's Time tab.</p>
${people
  .map(
    (p) => `<h3 style="margin:16px 0 6px;font-size:15px;color:#0f172a;">${escapeHtml(p.staffName)}</h3>
<ul style="font-size:14px;margin:0;padding-left:18px;">${p.items
      .map((i) => `<li>${escapeHtml(leaveDateLabel(i.dayKey))}, clocked on ${escapeHtml(formatTime(i.clockIn))} — <a href="${escapeHtml(jobTimeLink(appUrl, i.jobId))}">${escapeHtml(jobLabel(i))}</a></li>`)
      .join("")}</ul>`
  )
  .join("\n")}
<p style="margin-top:18px;"><a href="${escapeHtml(`${appUrl}/dashboard`)}" style="background:#2563eb;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-size:14px;">Open the dashboard</a></p>
</div>`;

  return { subject, html, text };
}

/** The Monday digest's short form. */
export interface DigestSignOuts {
  count: number;
  top: { staffName: string; job: string; day: string; clockOn: string }[];
}

export const DIGEST_SIGNOUT_LIMIT = 8;

export function signOutsDigest(items: readonly UnfixedSignOut[], limit = DIGEST_SIGNOUT_LIMIT): DigestSignOuts {
  return {
    count: items.length,
    top: items.slice(0, limit).map((i) => ({ staffName: i.staffName, job: jobLabel(i), day: leaveDateLabel(i.dayKey), clockOn: formatTime(i.clockIn) })),
  };
}
