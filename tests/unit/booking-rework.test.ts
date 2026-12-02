import { describe, it, expect } from "vitest";
import { planBookingSave, insertBookings, updateBooking, isMissingReworkColumn, type JobBooking, type BookingWriteClient, type BookingDraft } from "@/lib/bookings";
import { reworkLabel } from "@/lib/booking-rework";

// Rework bookings (0131): a booking can be "rework for a mistake"; the
// database links the time clocked on it to the mistake.

const JOB = "job-1";
const saved = (extra: Partial<JobBooking> = {}): JobBooking => ({
  id: "b1",
  job_id: JOB,
  staff_id: "dave",
  cost_center_id: "below",
  starts_at: "2026-12-03T20:00:00.000Z",
  ends_at: "2026-12-04T04:30:00.000Z",
  daily: false,
  all_day: true,
  ...extra,
});
const row = (extra: Partial<BookingDraft> = {}): BookingDraft => ({
  bookingId: "b1",
  staffIds: ["dave"],
  costCenterId: "below",
  schedule: { startDateKey: "2026-12-04", endDateKey: "2026-12-04", startTime: "07:00", endTime: "15:30", allDay: true },
  ...extra,
});

describe("planBookingSave — rework", () => {
  it("marks a saved booking as rework, and only that", () => {
    const plan = planBookingSave(JOB, [saved({ mistake_id: null })], [row({ mistakeId: "m1" })]);
    expect(plan.updates).toEqual([{ id: "b1", patch: { mistake_id: "m1" } }]);
  });
  it("clears it", () => {
    const plan = planBookingSave(JOB, [saved({ mistake_id: "m1" })], [row({ mistakeId: null })]);
    expect(plan.updates).toEqual([{ id: "b1", patch: { mistake_id: null } }]);
  });
  it("never names the column when the dialog doesn't know it (before 0131)", () => {
    const plan = planBookingSave(JOB, [saved()], [row({ mistakeId: undefined })]);
    expect(plan.updates).toEqual([]);
    const ins = planBookingSave(JOB, [], [row({ bookingId: undefined, staffIds: ["dave", "sam"] })]);
    expect(ins.inserts.every((i) => !("mistake_id" in i))).toBe(true);
  });
  it("new bookings on a rework row carry the mistake", () => {
    const plan = planBookingSave(JOB, [], [row({ bookingId: undefined, staffIds: ["dave", "sam"], mistakeId: "m1" })]);
    expect(plan.inserts.map((i) => i.mistake_id)).toEqual(["m1", "m1"]);
    expect(plan.inserts.every((i) => i.cost_center_id === "below")).toBe(true);
  });
});

describe("writes before 0131", () => {
  const missing = { code: "PGRST204", message: "Could not find the 'mistake_id' column of 'job_bookings' in the schema cache" };
  it("recognises the missing column", () => {
    expect(isMissingReworkColumn(missing)).toBe(true);
    expect(isMissingReworkColumn({ code: "PGRST204", message: "Could not find the 'note' column" })).toBe(false);
  });
  it("insert retries without the mistake", async () => {
    const sent: unknown[] = [];
    const client = {
      from: () => ({
        insert: (rows: unknown) => ({
          select: async () => {
            sent.push(rows);
            const r = rows as Record<string, unknown>[];
            return r.some((x) => "mistake_id" in x) ? { data: null, error: missing } : { data: r.map((x, i) => ({ ...x, id: `n${i}` })), error: null };
          },
        }),
      }),
    } as unknown as BookingWriteClient;
    const res = await insertBookings(client, [{ job_id: JOB, staff_id: "dave", cost_center_id: "below", starts_at: "x", ends_at: null, daily: false, all_day: true, mistake_id: "m1" }]);
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(2);
  });
  it("a rework-only update has nothing left to write", async () => {
    let calls = 0;
    const client = {
      from: () => ({
        update: () => ({ eq: async () => (calls++, { error: missing, count: null }) }),
      }),
    } as unknown as BookingWriteClient;
    expect(await updateBooking(client, "b1", { mistake_id: "m1" })).toEqual({ ok: true });
    expect(calls).toBe(1);
  });
});

describe("reworkLabel", () => {
  it("names the mistake", () => {
    expect(reworkLabel("m1", [{ id: "m1", description: "Drain laid at wrong fall" }])).toBe("Rework: Drain laid at wrong fall");
    expect(reworkLabel("m9", [])).toBe("Rework for a mistake");
    expect(reworkLabel(null, [])).toBeNull();
  });
});
