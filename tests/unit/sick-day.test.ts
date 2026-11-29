import { describe, it, expect } from "vitest";
import {
  SICK_DAY_HOURS,
  canOfferSickOn,
  existingSickLeave,
  isRealDateKey,
  isRemovableSickDay,
  mayOfferRemove,
  otherFullDayLeave,
  sickDateProblem,
  sickDayBookings,
  sickDayRow,
  type LeaveRow,
} from "@/lib/sick-day";
import { FULL_DAY_MIN_HOURS, leaveDays } from "@/lib/staff-leave";

const row = (over: Partial<LeaveRow> = {}): LeaveRow => ({
  id: "l1",
  staff_id: "dave",
  start_date: "2026-11-30",
  end_date: "2026-11-30",
  hours: 7.6,
  start_time: null,
  end_time: null,
  leave_type: "sick",
  ...over,
});

describe("sick day dates", () => {
  it("knows a real date", () => {
    expect(isRealDateKey("2026-11-30")).toBe(true);
    expect(isRealDateKey("2026-02-30")).toBe(false);
    expect(isRealDateKey("30/11/2026")).toBe(false);
    expect(isRealDateKey(undefined)).toBe(false);
  });

  it("accepts 60 days back to 400 ahead", () => {
    const today = "2026-11-29";
    expect(sickDateProblem("2026-11-29", today)).toBeNull();
    expect(sickDateProblem("2026-09-30", today)).toBeNull();
    expect(sickDateProblem("2026-09-29", today)).toMatch(/60 days/);
    expect(sickDateProblem("2028-01-03", today)).toBeNull();
    expect(sickDateProblem("2028-01-04", today)).toMatch(/too far/);
    expect(sickDateProblem("nope", today)).toBe("Pick a day.");
  });

  it("offers Sick from a week back", () => {
    expect(canOfferSickOn("2026-11-22", "2026-11-29")).toBe(true);
    expect(canOfferSickOn("2026-11-21", "2026-11-29")).toBe(false);
    expect(canOfferSickOn("2027-03-01", "2026-11-29")).toBe(true);
  });
});

describe("the row written", () => {
  it("is one whole sick day, no times", () => {
    const r = sickDayRow("dave", "2026-11-30", "office-1");
    expect(r).toMatchObject({ staff_id: "dave", leave_type: "sick", start_date: "2026-11-30", end_date: "2026-11-30", created_by: "office-1" });
    expect(r).not.toHaveProperty("start_time");
    expect(SICK_DAY_HOURS).toBeGreaterThanOrEqual(FULL_DAY_MIN_HOURS);
    const days = leaveDays({ ...r, id: null, start_time: null, end_time: null, hours: r.hours });
    expect(days).toHaveLength(1);
    expect(days[0].fullDay).toBe(true);
  });
});

describe("already sick / other leave", () => {
  it("finds sick leave covering the day as a full day", () => {
    expect(existingSickLeave([row()], "dave", "2026-11-30")?.id).toBe("l1");
    // A week of sick leave covers the Monday.
    expect(existingSickLeave([row({ start_date: "2026-11-30", end_date: "2026-12-04", hours: 38 })], "dave", "2026-11-30")).not.toBeNull();
    // Someone else's.
    expect(existingSickLeave([row()], "sam", "2026-11-30")).toBeNull();
    // A 2-hour doctor's visit isn't a sick day.
    expect(existingSickLeave([row({ hours: 2 })], "dave", "2026-11-30")).toBeNull();
    // A weekend inside a range isn't covered.
    expect(existingSickLeave([row({ start_date: "2026-11-27", end_date: "2026-11-30", hours: 15.2 })], "dave", "2026-11-28")).toBeNull();
  });

  it("finds other full-day leave", () => {
    expect(otherFullDayLeave([row({ leave_type: "annual" })], "dave", "2026-11-30")).not.toBeNull();
    expect(otherFullDayLeave([row()], "dave", "2026-11-30")).toBeNull();
  });
});

describe("what can be removed", () => {
  it("only a one-day sick row from the app", () => {
    expect(isRemovableSickDay(row())).toBe(true);
    expect(isRemovableSickDay(row({ leave_type: "annual" }))).toBe(false);
    expect(isRemovableSickDay(row({ end_date: "2026-12-01" }))).toBe(false);
    expect(isRemovableSickDay(row({ start_time: "09:00", end_time: "11:00" }))).toBe(false);
    expect(isRemovableSickDay(row({ xero_leave_application_id: "x" }))).toBe(false);
  });

  it("offers Remove on one-day sick or withheld-type tiles only", () => {
    expect(mayOfferRemove(row())).toBe(true);
    expect(mayOfferRemove(row({ leave_type: null }))).toBe(true);
    expect(mayOfferRemove(row({ leave_type: "annual" }))).toBe(false);
    expect(mayOfferRemove(row({ end_date: "2026-12-01" }))).toBe(false);
  });
});

describe("bookings listed in the confirm", () => {
  const jobs: Record<string, { job_number: number; title: string; status: string }> = {
    a: { job_number: 101, title: "Sewer", status: "scheduled" },
    b: { job_number: 102, title: "Storm", status: "scheduled" },
    c: { job_number: 103, title: "Done", status: "completed" },
  };
  const days: Record<string, { dateKey: string; startIso: string }[]> = {
    b1: [{ dateKey: "2026-11-30", startIso: "2026-11-30T02:00:00Z" }],
    b2: [{ dateKey: "2026-11-30", startIso: "2026-11-29T21:00:00Z" }],
    b3: [{ dateKey: "2026-12-01", startIso: "2026-11-30T21:00:00Z" }],
    b4: [{ dateKey: "2026-11-30", startIso: "2026-11-29T21:00:00Z" }],
    b5: [{ dateKey: "2026-11-30", startIso: "2026-11-29T21:00:00Z" }],
  };
  it("lists that person's open bookings that day, earliest first", () => {
    const out = sickDayBookings(
      [
        { id: "b1", job_id: "a", staff_id: "dave" },
        { id: "b2", job_id: "b", staff_id: "dave" },
        { id: "b3", job_id: "a", staff_id: "dave" },
        { id: "b4", job_id: "c", staff_id: "dave" },
        { id: "b5", job_id: "a", staff_id: "sam" },
      ],
      "dave",
      "2026-11-30",
      (id) => days[id] ?? [],
      (id) => jobs[id],
    );
    expect(out.map((b) => b.jobNumber)).toEqual([102, 101]);
  });
});
