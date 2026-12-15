import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/xero", () => ({ getRefreshedXero: vi.fn() }));
vi.mock("@/lib/xero-staff-create", () => ({ cannotAddReason: vi.fn(), loadExistingByEmail: vi.fn() }));

import { planLeaveSync, type ExistingLeaveRow } from "@/lib/xero-leave-sync";
import { insertXeroLeave, xeroLeaveRow } from "@/lib/xero-payroll-import";
import type { ImportedLeave } from "@/lib/xero-payroll";

const leave = (over: Partial<ImportedLeave> = {}): ImportedLeave => ({
  xeroLeaveApplicationId: "la1",
  xeroEmployeeId: "e1",
  leaveType: "annual",
  start: "2027-01-04",
  end: "2027-01-08",
  hours: 38,
  title: "Christmas leave",
  unpaid: false,
  ...over,
});

const row = (over: Partial<ExistingLeaveRow> = {}): ExistingLeaveRow => ({
  id: "r1",
  staff_id: "s1",
  leave_type: "annual",
  start_date: "2027-01-04",
  end_date: "2027-01-08",
  hours: "38.00",
  xero_leave_application_id: "la1",
  unpaid: false,
  ...over,
});

const staff = new Map([["e1", "s1"]]);
const base = { staffByEmployee: staff, today: "2026-12-15", complete: true };

describe("planLeaveSync", () => {
  it("adds leave the app doesn't have", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [leave()], rows: [] });
    expect(plan.inserts).toEqual([{ staffId: "s1", leave: leave() }]);
    expect(plan.updates).toEqual([]);
    expect(plan.deletes).toEqual([]);
  });

  it("adds unpaid leave (Leave Without Pay) too", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [leave({ unpaid: true, leaveType: "other" })], rows: [] });
    expect(plan.inserts[0].leave.unpaid).toBe(true);
  });

  it("leaves unchanged leave alone", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [leave()], rows: [row()] });
    expect(plan).toEqual({ inserts: [], updates: [], deletes: [] });
  });

  it("updates leave whose dates or hours changed in Xero", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [leave({ end: "2027-01-12", hours: 60.8 })], rows: [row()] });
    expect(plan.updates).toEqual([{ id: "r1", staffId: "s1", leave: leave({ end: "2027-01-12", hours: 60.8 }) }]);
  });

  it("doesn't compare unpaid before 0141 (the row has no such key)", () => {
    const { unpaid: _u, ...old } = row();
    const plan = planLeaveSync({ ...base, xeroLeave: [leave()], rows: [old] });
    expect(plan.updates).toEqual([]);
  });

  it("skips leave already typed in by hand (same person, type, overlapping)", () => {
    const hand = row({ id: "h1", xero_leave_application_id: null, start_date: "2027-01-05", end_date: "2027-01-05" });
    const plan = planLeaveSync({ ...base, xeroLeave: [leave()], rows: [hand] });
    expect(plan.inserts).toEqual([]);
  });

  it("ignores Xero employees the app couldn't pair", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [leave({ xeroEmployeeId: "e9" })], rows: [] });
    expect(plan.inserts).toEqual([]);
  });

  it("removes leave cancelled in Xero that hasn't finished", () => {
    const plan = planLeaveSync({ ...base, xeroLeave: [], rows: [row()] });
    expect(plan.deletes).toEqual(["r1"]);
  });

  it("keeps finished leave, hand-entered leave and other people's leave", () => {
    const rows = [
      row({ id: "past", start_date: "2026-11-02", end_date: "2026-11-06", xero_leave_application_id: "old" }),
      row({ id: "hand", xero_leave_application_id: null }),
      row({ id: "other", staff_id: "s2", xero_leave_application_id: "la2" }),
    ];
    expect(planLeaveSync({ ...base, xeroLeave: [], rows }).deletes).toEqual([]);
  });

  it("deletes nothing when Xero's list may be incomplete", () => {
    expect(planLeaveSync({ ...base, complete: false, xeroLeave: [], rows: [row()] }).deletes).toEqual([]);
  });
});

describe("insertXeroLeave", () => {
  const fakeDb = (results: { error: any; count: number | null }[]) => {
    const inserted: any[][] = [];
    const db = {
      from: () => ({
        insert: (rows: any[]) => {
          inserted.push(rows);
          return Promise.resolve(results.shift());
        },
      }),
    };
    return { db: db as any, inserted };
  };

  it("saves the unpaid flag", async () => {
    const { db, inserted } = fakeDb([{ error: null, count: 1 }]);
    const res = await insertXeroLeave(db, [xeroLeaveRow(leave({ unpaid: true }), "s1", null)]);
    expect(res).toMatchObject({ error: null, count: 1, skippedUnpaid: 0 });
    expect(inserted[0][0]).toMatchObject({ staff_id: "s1", unpaid: true, notes: "From Xero: Christmas leave", created_by: null });
  });

  it("before 0141: saves paid leave without the column and leaves unpaid out", async () => {
    const { db, inserted } = fakeDb([
      { error: { code: "PGRST204", message: "Could not find the 'unpaid' column of 'staff_leave'" }, count: null },
      { error: null, count: 1 },
    ]);
    const res = await insertXeroLeave(db, [
      xeroLeaveRow(leave(), "s1", null),
      xeroLeaveRow(leave({ xeroLeaveApplicationId: "la2", unpaid: true }), "s1", null),
    ]);
    expect(res).toMatchObject({ error: null, count: 1, skippedUnpaid: 1 });
    expect(inserted[1]).toHaveLength(1);
    expect(inserted[1][0]).not.toHaveProperty("unpaid");
  });
});
