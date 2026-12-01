import { describe, it, expect } from "vitest";
import {
  doneCandidateJobIds,
  doneDayKeys,
  doneDaysByBooking,
  doneDetailText,
  isDoneAnyDay,
  isDoneOn,
  withoutDoneBookings,
  DONE_NOTE_COLUMNS,
  type DoneBooking,
  type DoneNote,
} from "@/lib/booking-done-for-day";

// Melbourne is UTC+11 in November.
const iggyMon: DoneBooking = {
  id: "b1",
  job_id: "j327",
  staff_id: "iggy",
  starts_at: "2026-11-23T20:00:00Z", // Mon 24 Nov 07:00
  ends_at: "2026-11-24T04:30:00Z", // Mon 24 Nov 15:30
  daily: false,
};
const daily: DoneBooking = {
  id: "b2",
  job_id: "j1",
  staff_id: "dave",
  starts_at: "2026-11-23T20:00:00Z", // Mon 24 Nov 07:00
  ends_at: "2026-11-26T04:30:00Z", // Wed 26 Nov 15:30, daily
  daily: true,
};
const note = (over: Partial<DoneNote>): DoneNote => ({
  job_id: "j327",
  author_id: "iggy",
  source: "day_finish",
  created_at: "2026-11-24T04:12:00Z", // Mon 24 Nov 3:12 pm
  ...over,
});

describe("doneDaysByBooking", () => {
  it("marks the booking's day when its technician finished for the day on it", () => {
    const done = doneDaysByBooking([iggyMon], [note({})]);
    expect(done.b1).toEqual([{ dateKey: "2026-11-24", source: "day_finish", at: "2026-11-24T04:12:00Z" }]);
    expect(doneDayKeys(done)).toEqual({ b1: ["2026-11-24"] });
  });

  it("counts a stage sign-off too, and reads Postgres' text timestamps", () => {
    const done = doneDaysByBooking([iggyMon], [note({ source: "stage_complete", created_at: "2026-11-24 04:12:00+00" })]);
    expect(done.b1?.[0]?.source).toBe("stage_complete");
  });

  it("ignores someone else's note, another job, other sources and other days", () => {
    expect(
      doneDaysByBooking(
        [iggyMon],
        [
          note({ author_id: "dave" }),
          note({ job_id: "other" }),
          note({ source: "schedule" }),
          note({ source: null }),
          note({ created_at: "2026-11-24T14:00:00Z" }), // Tue 25 Nov 1 am Melbourne
          note({ created_at: null }),
        ],
      ),
    ).toEqual({});
  });

  it("marks only the day of a daily booking it was finished on (Melbourne day, not UTC)", () => {
    // 22:30Z on the 24th is 25 Nov 09:30 Melbourne.
    const done = doneDaysByBooking([daily], [note({ job_id: "j1", author_id: "dave", created_at: "2026-11-24T22:30:00Z" })]);
    expect(done.b2?.map((d) => d.dateKey)).toEqual(["2026-11-25"]);
  });

  it("keeps the latest action of the day", () => {
    const done = doneDaysByBooking(
      [iggyMon],
      [note({ created_at: "2026-11-24T05:00:00Z", source: "stage_complete" }), note({})],
    );
    expect(done.b1?.[0]?.at).toBe("2026-11-24T05:00:00Z");
  });

  it("never marks an Unassigned booking", () => {
    expect(doneDaysByBooking([{ ...iggyMon, staff_id: null }], [note({})])).toEqual({});
  });
});

describe("helpers", () => {
  it("isDoneOn / isDoneAnyDay", () => {
    expect(isDoneOn({ done_days: ["2026-11-24"] }, "2026-11-24")).toBe(true);
    expect(isDoneOn({ done_days: ["2026-11-24"] }, "2026-11-25")).toBe(false);
    expect(isDoneOn({}, "2026-11-24")).toBe(false);
    expect(isDoneAnyDay({ done_days: [] })).toBe(false);
    expect(isDoneAnyDay({ done_days: ["2026-11-24"] })).toBe(true);
  });

  it("a done booking is never Not attended", () => {
    const items = [{ bookingId: "b1" }, { bookingId: "b9" }];
    expect(withoutDoneBookings(items, { b1: [] })).toEqual([{ bookingId: "b9" }]);
  });

  it("candidate jobs: someone's booking with a day in the window up to today", () => {
    const future: DoneBooking = { ...iggyMon, id: "f", job_id: "jf", starts_at: "2026-12-09T20:00:00Z", ends_at: "2026-12-10T04:30:00Z" };
    const unassigned: DoneBooking = { ...iggyMon, id: "u", job_id: "ju", staff_id: null };
    const old: DoneBooking = { ...iggyMon, id: "o", job_id: "jo", starts_at: "2026-08-01T00:00:00Z", ends_at: "2026-08-01T05:00:00Z" };
    expect(doneCandidateJobIds([iggyMon, future, unassigned, old, daily], { todayKey: "2026-12-01", fromKey: "2026-10-01" })).toEqual([
      "j1",
      "j327",
    ]);
  });

  it("detail text names what was done and when (Melbourne time)", () => {
    expect(doneDetailText({ source: "day_finish", at: "2026-11-24T04:12:00Z" })).toBe("Finished for the day at 3:12 pm");
    expect(doneDetailText({ source: "stage_complete", at: "2026-11-23T22:05:00Z" })).toBe("Stage signed off at 9:05 am");
  });

  it("reads no note text and nothing money-named", () => {
    expect(DONE_NOTE_COLUMNS).not.toMatch(/content|text|amount|rate|price|cost/);
  });
});
