import { describe, it, expect } from "vitest";
import { summariseStaffAttendance, parsePeriod } from "@/lib/staff-attendance-report";

// Reports → Staff attendance & clocking (2 Dec 2026).
const site = { lat: -37.65, lng: 145.02, fenceM: 150 };
const base = {
  jobStatus: new Map([["j1", "in_progress"], ["j2", "completed"], ["j3", "cancelled"]]),
  sites: new Map([["j1", site], ["j2", site]]),
  staffNames: new Map([["dave", "Dave"], ["iggy", "Iggy"]]),
  fromKey: "2026-11-23",
  todayKey: "2026-12-02",
  now: new Date("2026-12-02T03:00:00Z"),
};
// Mon 30 Nov 7:00 Melbourne (AEDT) = 29 Nov 20:00 UTC.
const booking = (staff: string, job: string, start: string, end: string, daily = false, missed = false) => ({
  job_id: job, staff_id: staff, starts_at: start, ends_at: end, daily, missed_at: missed ? "2026-11-30T05:00:00Z" : null,
});

describe("summariseStaffAttendance", () => {
  it("counts the crew's second technician too (bookings, not assigned_to), and attendance by booked day", () => {
    const rows = summariseStaffAttendance({
      ...base,
      bookings: [
        booking("dave", "j1", "2026-11-29T20:00:00Z", "2026-12-01T04:30:00Z", true), // Mon + Tue daily
        booking("iggy", "j1", "2026-11-29T20:00:00Z", "2026-11-30T04:30:00Z"), // Mon
        booking("iggy", "j2", "2026-11-30T20:00:00Z", "2026-12-01T04:30:00Z", false, true), // Tue, flagged
        booking("iggy", "j3", "2026-11-30T20:00:00Z", "2026-12-01T04:30:00Z"), // cancelled job
      ],
      entries: [
        { staff_id: "dave", job_id: "j1", clock_in: "2026-11-29T20:05:00Z", clock_out: "2026-11-30T04:30:00Z", hours: 8.4, entry_type: "work" },
        { staff_id: "iggy", job_id: "j1", clock_in: "2026-11-29T20:10:00Z", clock_out: "2026-11-30T04:00:00Z", hours: 7.8, entry_type: "work" },
      ],
    });
    const dave = rows.find((r) => r.staffId === "dave")!;
    const iggy = rows.find((r) => r.staffId === "iggy")!;
    expect(dave).toMatchObject({ jobsBooked: 1, bookedDays: 2, attendedDays: 1, attendancePct: 50 });
    expect(iggy).toMatchObject({ jobsBooked: 2, jobsCompleted: 1, bookedDays: 2, attendedDays: 1, missedDays: 1 });
  });

  it("scores clocking: on site at each end, closed by themselves within 16 h", () => {
    const near = { lat: -37.6501, lng: 145.0201 };
    const far = { lat: -37.7, lng: 145.1 };
    const rows = summariseStaffAttendance({
      ...base,
      bookings: [],
      entries: [
        // perfect
        { staff_id: "dave", job_id: "j1", clock_in: "2026-11-29T20:00:00Z", clock_out: "2026-11-30T04:00:00Z", hours: 8, entry_type: "work", clock_in_lat: near.lat, clock_in_lng: near.lng, clock_out_lat: near.lat, clock_out_lng: near.lng },
        // clocked off from home, and fixed by the office
        { staff_id: "dave", job_id: "j1", clock_in: "2026-11-30T20:00:00Z", clock_out: "2026-12-01T05:00:00Z", hours: 9, entry_type: "work", edited_by: "office", clock_in_lat: near.lat, clock_in_lng: near.lng, clock_out_lat: far.lat, clock_out_lng: far.lng },
        // forgotten — still open after 16 h
        { staff_id: "dave", job_id: "j2", clock_in: "2026-11-30T20:00:00Z", clock_out: null, hours: null, entry_type: "work" },
        // travel never counts
        { staff_id: "dave", job_id: "j2", clock_in: "2026-11-30T19:00:00Z", clock_out: "2026-11-30T20:00:00Z", hours: 1, entry_type: "travel" },
      ],
    });
    const dave = rows[0];
    expect(dave).toMatchObject({ entries: 3, onCheckedOn: 2, onSiteOn: 2, offChecked: 2, onSiteOff: 1, closeChecked: 3, closedProperly: 1, clockedHours: 17 });
    expect(dave.clockingPct).toBe(Math.round((4 / 7) * 1000) / 10);
  });

  it("nothing to check → no score", () => {
    const rows = summariseStaffAttendance({ ...base, bookings: [booking("dave", "j1", "2026-12-01T20:00:00Z", "2026-12-02T04:00:00Z")], entries: [] });
    expect(rows[0]).toMatchObject({ jobsBooked: 1, bookedDays: 0, attendancePct: null, clockingPct: null });
  });
});

describe("parsePeriod", () => {
  it("allows 7/30/90, defaults to 30", () => {
    expect(parsePeriod("7")).toBe(7);
    expect(parsePeriod("90")).toBe(90);
    expect(parsePeriod("5")).toBe(30);
    expect(parsePeriod(undefined)).toBe(30);
  });
});
