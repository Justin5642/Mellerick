// Reports → Staff attendance & clocking (Justin, 2 Dec 2026): "jobs by staff
// member doesn't seem to be accurate with the amount of jobs assigned to
// attend", and "a percentage … of efficiency of logging on and off".
//
// The old "Jobs by Staff Member" card counted jobs.assigned_to — only the
// crew's PRIMARY assignee (0059), for all time, Simpro imports included — so a
// second technician on a crew job, or anyone booked through job_bookings (0079),
// never showed. This counts what each person was actually BOOKED to attend
// (job_bookings, the 0071/0079 day rules — never starts_at alone) over a period,
// whether they turned up (a WORK clock-on on that job that day), and how well
// they clock on and off.
//
// HOURS AND COUNTS ONLY — no rate, amount or value goes in or out.

import { bookedDayKeys } from "@/lib/booking-attendance";
import { clockPlace } from "@/lib/clock-location";
import { dateKeyInBusinessTZ } from "@/lib/date";

export interface ReportBooking {
  job_id: string;
  staff_id: string | null;
  starts_at: string;
  ends_at: string | null;
  daily: boolean;
  missed_at?: string | null;
}

export interface ReportEntry {
  staff_id: string | null;
  job_id: string | null;
  clock_in: string | null;
  clock_out: string | null;
  hours: number | string | null;
  entry_type?: string | null;
  edited_by?: string | null;
  clock_in_lat?: number | null;
  clock_in_lng?: number | null;
  clock_in_accuracy?: number | null;
  clock_out_lat?: number | null;
  clock_out_lng?: number | null;
  clock_out_accuracy?: number | null;
}

export interface ReportSite {
  lat: number | null;
  lng: number | null;
  fenceM?: number | null;
}

export interface StaffAttendanceRow {
  staffId: string;
  name: string;
  /** Distinct jobs they were booked on, on a day in the period. */
  jobsBooked: number;
  /** …of which the job is now completed. */
  jobsCompleted: number;
  /** (booking, day) pairs in the period up to yesterday. */
  bookedDays: number;
  /** …with a work clock-on on that job that day. */
  attendedDays: number;
  /** …flagged "Didn't make it" (0121) and not attended. */
  missedDays: number;
  attendancePct: number | null;
  /** Work entries clocked on in the period. */
  entries: number;
  clockedHours: number;
  /** Clock-ons with a phone position at a pinned site, and those inside the fence. */
  onCheckedOn: number;
  onSiteOn: number;
  offChecked: number;
  onSiteOff: number;
  /** Entries that should be closed by now, and those the person closed themselves within 16 h. */
  closeChecked: number;
  closedProperly: number;
  /** All the clocking checks together. Null when nothing could be checked. */
  clockingPct: number | null;
}

/** Hours a work entry may run before it counts as a forgotten clock-off (as the backstop). */
export const MAX_SHIFT_HOURS = 16;

const pct = (ok: number, of: number) => (of > 0 ? Math.round((ok / of) * 1000) / 10 : null);
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function summariseStaffAttendance(input: {
  bookings: readonly ReportBooking[];
  /** Job id → status. Bookings on cancelled jobs (or unknown jobs) are left out. */
  jobStatus: ReadonlyMap<string, string>;
  entries: readonly ReportEntry[];
  /** Job id → its site's pin and fence. */
  sites: ReadonlyMap<string, ReportSite>;
  staffNames: ReadonlyMap<string, string>;
  /** First Melbourne day of the period, inclusive. */
  fromKey: string;
  /** Today, Melbourne. Booked days before it are judged; today counts toward jobsBooked only. */
  todayKey: string;
  now: Date;
}): StaffAttendanceRow[] {
  const rows = new Map<string, StaffAttendanceRow>();
  const row = (staffId: string) => {
    let r = rows.get(staffId);
    if (!r) {
      r = {
        staffId,
        name: input.staffNames.get(staffId) ?? "Unknown",
        jobsBooked: 0,
        jobsCompleted: 0,
        bookedDays: 0,
        attendedDays: 0,
        missedDays: 0,
        attendancePct: null,
        entries: 0,
        clockedHours: 0,
        onCheckedOn: 0,
        onSiteOn: 0,
        offChecked: 0,
        onSiteOff: 0,
        closeChecked: 0,
        closedProperly: 0,
        clockingPct: null,
      };
      rows.set(staffId, r);
    }
    return r;
  };

  // Who clocked on to which job on which day.
  const attended = new Set<string>();
  for (const e of input.entries) {
    if (!e.staff_id || !e.job_id || !e.clock_in || (e.entry_type && e.entry_type !== "work")) continue;
    attended.add(`${e.staff_id}|${e.job_id}|${dateKeyInBusinessTZ(e.clock_in)}`);
  }

  // ---- bookings
  const jobsSeen = new Map<string, Set<string>>();
  const daysSeen = new Set<string>();
  for (const b of input.bookings) {
    if (!b.staff_id) continue;
    const status = input.jobStatus.get(b.job_id);
    if (!status || status === "cancelled") continue;
    const days = bookedDayKeys(b).filter((d) => d >= input.fromKey && d <= input.todayKey);
    if (days.length === 0) continue;
    const r = row(b.staff_id);
    const jobs = jobsSeen.get(b.staff_id) ?? new Set<string>();
    if (!jobs.has(b.job_id)) {
      jobs.add(b.job_id);
      r.jobsBooked++;
      if (status === "completed") r.jobsCompleted++;
    }
    jobsSeen.set(b.staff_id, jobs);
    for (const d of days) {
      if (d >= input.todayKey) continue;
      // Two bookings for one person on one job and day are one day to attend.
      const key = `${b.staff_id}|${b.job_id}|${d}`;
      if (daysSeen.has(key)) continue;
      daysSeen.add(key);
      r.bookedDays++;
      if (attended.has(key)) r.attendedDays++;
      else if (b.missed_at) r.missedDays++;
    }
  }

  // ---- clocking
  const nowMs = input.now.getTime();
  for (const e of input.entries) {
    if (!e.staff_id || !e.clock_in || (e.entry_type && e.entry_type !== "work")) continue;
    if (dateKeyInBusinessTZ(e.clock_in) < input.fromKey) continue;
    const r = row(e.staff_id);
    r.entries++;
    if (e.clock_out) r.clockedHours += Math.max(0, num(e.hours));
    const site = e.job_id ? input.sites.get(e.job_id) ?? null : null;
    const on = clockPlace({ lat: e.clock_in_lat, lng: e.clock_in_lng, accuracy: e.clock_in_accuracy ?? null }, site);
    if (on) {
      r.onCheckedOn++;
      if (!on.outside) r.onSiteOn++;
    }
    if (e.clock_out) {
      const off = clockPlace({ lat: e.clock_out_lat, lng: e.clock_out_lng, accuracy: e.clock_out_accuracy ?? null }, site);
      if (off) {
        r.offChecked++;
        if (!off.outside) r.onSiteOff++;
      }
    }
    // Closed properly: off within 16 h, by themselves (not corrected by someone else).
    const runMs = nowMs - new Date(e.clock_in).getTime();
    if (e.clock_out || runMs > MAX_SHIFT_HOURS * 3_600_000) {
      r.closeChecked++;
      const ranH = e.clock_out ? (new Date(e.clock_out).getTime() - new Date(e.clock_in).getTime()) / 3_600_000 : Infinity;
      const byOther = !!e.edited_by && e.edited_by !== e.staff_id;
      if (e.clock_out && ranH <= MAX_SHIFT_HOURS && !byOther) r.closedProperly++;
    }
  }

  for (const r of rows.values()) {
    r.clockedHours = Math.round(r.clockedHours * 10) / 10;
    r.attendancePct = pct(r.attendedDays, r.bookedDays);
    r.clockingPct = pct(r.onSiteOn + r.onSiteOff + r.closedProperly, r.onCheckedOn + r.offChecked + r.closeChecked);
  }
  return [...rows.values()].sort((a, b) => b.jobsBooked - a.jobsBooked || a.name.localeCompare(b.name));
}

/** Allowed report periods, in days. */
export const PERIOD_DAYS = [7, 30, 90] as const;
export function parsePeriod(v: string | null | undefined): number {
  const n = Number(v);
  return (PERIOD_DAYS as readonly number[]).includes(n) ? n : 30;
}
