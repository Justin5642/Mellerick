import { describe, it, expect } from "vitest";
import { isActionedOffMyJobs, jobsStillOnMyJobs, latestInstant, normaliseTimestamp } from "@/lib/my-jobs-actioned";

// Melbourne is UTC+11 in November. Mon 30 Nov 2026.
const MON_4PM = "2026-11-30T05:00:00Z"; // Mon 16:00 Melbourne
const booking = (starts_at: string, ends_at: string | null, daily = false) => ({ starts_at, ends_at, daily });
const MON_BOOKING = booking("2026-11-29T20:00:00Z", "2026-11-30T04:30:00Z"); // Mon 07:00–15:30
const TUE_BOOKING = booking("2026-11-30T20:00:00Z", "2026-12-01T04:30:00Z"); // Tue 07:00–15:30

describe("isActionedOffMyJobs", () => {
  it("no action = shown", () => {
    expect(isActionedOffMyJobs({ actions: [], bookings: [MON_BOOKING] })).toBe(false);
  });

  it("Finish for today (or a stage sign-off) hides the job", () => {
    expect(isActionedOffMyJobs({ actions: [MON_4PM], bookings: [MON_BOOKING] })).toBe(true);
  });

  it("a booking tomorrow brings it back", () => {
    expect(isActionedOffMyJobs({ actions: [MON_4PM], bookings: [MON_BOOKING, TUE_BOOKING] })).toBe(false);
  });

  it("a booking later the SAME day does not bring it back", () => {
    const evening = booking("2026-11-30T07:00:00Z", "2026-11-30T09:00:00Z"); // Mon 18:00–20:00
    expect(isActionedOffMyJobs({ actions: [MON_4PM], bookings: [MON_BOOKING, evening] })).toBe(true);
  });

  it("a daily booking spanning today and tomorrow brings it back (tomorrow is booked)", () => {
    const monTue = booking("2026-11-29T20:00:00Z", "2026-12-01T04:30:00Z", true);
    expect(isActionedOffMyJobs({ actions: [MON_4PM], bookings: [monTue] })).toBe(false);
  });

  it("a daily booking that ends today does not", () => {
    const friMon = booking("2026-11-26T20:00:00Z", "2026-11-30T04:30:00Z", true);
    expect(isActionedOffMyJobs({ actions: [MON_4PM], bookings: [friMon] })).toBe(true);
  });

  it("the LATEST action counts: finishing again tomorrow hides it again", () => {
    const tue4pm = "2026-12-01T05:00:00Z";
    expect(
      isActionedOffMyJobs({ actions: [MON_4PM, tue4pm], bookings: [TUE_BOOKING] }),
    ).toBe(true);
  });

  it("compares instants, not text (+00:00 vs Z)", () => {
    expect(latestInstant(["2026-11-30T05:00:00+00:00", "2026-11-30T04:00:00Z"])).toBe("2026-11-30T05:00:00+00:00");
  });

  it("reads Postgres-style text as the mirror may hold it", () => {
    expect(normaliseTimestamp("2026-11-30 05:00:00+00")).toBe("2026-11-30T05:00:00+00:00");
    // 13:00 UTC Monday = 00:00 Tuesday Melbourne: a Tuesday booking is not AFTER it.
    expect(isActionedOffMyJobs({ actions: ["2026-11-30 13:30:00+00"], bookings: [TUE_BOOKING] })).toBe(true);
    expect(isActionedOffMyJobs({ actions: ["2026-11-30 05:00:00+00"], bookings: [TUE_BOOKING] })).toBe(false);
  });
});

describe("jobsStillOnMyJobs", () => {
  const jobs = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("drops only the jobs the user actioned, and only their own bookings bring one back", () => {
    const out = jobsStillOnMyJobs(jobs, "me", {
      actions: [
        { job_id: "a", at: MON_4PM },
        { job_id: "b", at: MON_4PM },
      ],
      bookings: [
        { job_id: "a", staff_id: "someone-else", ...TUE_BOOKING },
        { job_id: "b", staff_id: "me", ...TUE_BOOKING },
      ],
    });
    expect(out.map((j) => j.id)).toEqual(["b", "c"]);
  });

  it("another person's action doesn't hide it for me (the caller passes only mine)", () => {
    // The reads select author_id = me; with none of mine there is no action.
    const out = jobsStillOnMyJobs(jobs, "me", { actions: [], bookings: null });
    expect(out.map((j) => j.id)).toEqual(["a", "b", "c"]);
  });

  it("a clock-on after the action does NOT re-show the job — auto (still inside the fence) or manual", () => {
    // The rule takes no clock-ons at all: a technician's phone can't tell an
    // auto clock-on from a manual one (tech_time_entries has no auto_clocked).
    const out = jobsStillOnMyJobs(jobs, "me", {
      actions: [{ job_id: "c", at: MON_4PM }],
      bookings: [{ job_id: "c", staff_id: "me", ...MON_BOOKING }],
    });
    expect(out.map((j) => j.id)).toEqual(["a", "b"]);
  });
});
