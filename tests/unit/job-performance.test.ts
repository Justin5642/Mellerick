import { describe, it, expect } from "vitest";
import { computeJobPerformance, computePersonPerformance, quotedHoursFor, type PerfJob, type PerfTime } from "@/lib/job-performance";

const job = (id: string, over: Partial<PerfJob> = {}): PerfJob => ({ id, job_number: 1, title: "Job", status: "in_progress", customer: null, estimated_hours: null, ...over });
const t = (job_id: string, staff_id: string, hours: number, over: Partial<PerfTime> = {}): PerfTime => ({ job_id, staff_id, hours, entry_type: "work", variation_id: null, clock_in: "2026-10-01T00:00:00Z", ...over });

describe("quotedHoursFor", () => {
  it("prefers an accepted quote's hourly lines, then PO hours, then the estimate", () => {
    const j = job("j", { estimated_hours: 5 });
    const quote = [
      { job_id: "j", status: "accepted", quantity: 8, pricing_type: "hourly" },
      { job_id: "j", status: "accepted", quantity: 3, pricing_type: "material" },
      { job_id: "j", status: "draft", quantity: 100, pricing_type: "hourly" },
    ];
    const po = [{ job_id: "j", total_hours: 20, allocated_hours: [] }];
    expect(quotedHoursFor(j, quote, po)).toEqual({ hours: 8, source: "quote" });
    expect(quotedHoursFor(j, [], po)).toEqual({ hours: 20, source: "po" });
    expect(quotedHoursFor(j, [], [{ job_id: "j", total_hours: 0, allocated_hours: [4, 6] }])).toEqual({ hours: 10, source: "po" });
    expect(quotedHoursFor(j, [], [])).toEqual({ hours: 5, source: "estimate" });
    expect(quotedHoursFor(job("k"), [], [])).toBeNull();
  });
});

describe("computeJobPerformance", () => {
  const rows = computeJobPerformance(
    [job("over", { estimated_hours: 10 }), job("under", { estimated_hours: 20 }), job("unquoted")],
    [],
    [],
    [
      t("over", "a", 9),
      t("over", "b", 6),
      t("over", "a", 2, { variation_id: "v1" }),
      t("over", "a", 3, { entry_type: "travel" }),
      t("under", "a", 12),
      t("unquoted", "a", 40),
    ],
    () => 100
  );

  it("compares work hours with quoted hours, leaving travel and variation time out", () => {
    const over = rows.find((r) => r.job.id === "over")!;
    expect(over.actualHours).toBe(15);
    expect(over.variationHours).toBe(2);
    expect(over.varianceHours).toBe(5);
    expect(over.variancePct).toBe(50);
    expect(over.overrunCost).toBe(500);
    expect(over.byPerson).toEqual([{ staff_id: "a", hours: 9 }, { staff_id: "b", hours: 6 }]);
  });

  it("skips jobs without quoted hours and sorts the worst over-run first", () => {
    expect(rows.map((r) => r.job.id)).toEqual(["over", "under"]);
    expect(rows[1].overrunCost).toBeNull();
  });

  it("splits each job's quoted hours between people by the hours they put in", () => {
    const people = computePersonPerformance(rows);
    const a = people.find((p) => p.staff_id === "a")!;
    const b = people.find((p) => p.staff_id === "b")!;
    // over: quoted 10 split 9:6 → a 6, b 4; under: a gets all 20
    expect(a.quotedShare).toBeCloseTo(26, 6);
    expect(a.actualHours).toBe(21);
    expect(a.varianceHours).toBeCloseTo(-5, 6);
    expect(b.varianceHours).toBeCloseTo(2, 6);
    expect(b.overJobs).toBe(1);
  });
});
