import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { jobSearchFilter, matchingValues, JOB_STATUSES, JOB_PRIORITIES } from "@/lib/jobs-list";

// Phase 4 (Dec 2026): the Jobs list search uses only indexed terms.

describe("matchingValues", () => {
  it("matches a status by key or label", () => {
    expect(matchingValues(JOB_STATUSES, "progress")).toEqual(["in_progress"]);
    expect(matchingValues(JOB_STATUSES, "In Progress")).toEqual(["in_progress"]);
    expect(matchingValues(JOB_STATUSES, "hold")).toEqual(["on_hold"]);
    expect(matchingValues(JOB_STATUSES, "sched")).toEqual(["scheduled"]);
    expect(matchingValues(JOB_PRIORITIES, "urg")).toEqual(["urgent"]);
    expect(matchingValues(JOB_STATUSES, "Templestowe")).toEqual([]);
    expect(matchingValues(JOB_STATUSES, "  ")).toEqual([]);
  });

  it("lists exactly the values the database allows", () => {
    // jobs_status_check / jobs_priority_check: keep in step if one changes.
    expect([...JOB_STATUSES].sort()).toEqual(["cancelled", "completed", "in_progress", "on_hold", "pending", "scheduled"]);
    expect([...JOB_PRIORITIES].sort()).toEqual(["high", "low", "normal", "urgent"]);
  });
});

describe("jobSearchFilter", () => {
  it("never ORs a contains-search on status or priority (it forced a full scan)", () => {
    const f = jobSearchFilter("Templestowe", [], []);
    expect(f).toBe("title.ilike.%Templestowe%,description.ilike.%Templestowe%");
    expect(f).not.toMatch(/status\.ilike|priority\.ilike/);
  });

  it("adds the matching statuses and priorities by value", () => {
    expect(jobSearchFilter("high", [], [])).toContain("priority.in.(high)");
    expect(jobSearchFilter("progress", [], [])).toContain("status.in.(in_progress)");
  });

  it("keeps job number, customer and site matches", () => {
    const f = jobSearchFilter("#2542", ["c1", "c2"], ["s1"]);
    expect(f).toContain("job_number.eq.2542");
    expect(f).toContain("customer_id.in.(c1,c2)");
    expect(f).toContain("site_id.in.(s1)");
  });

  it("is what the Jobs list uses", () => {
    const src = readFileSync("components/jobs/jobs-list-client.tsx", "utf8");
    expect(src).toContain("jobSearchFilter(");
    expect(src).not.toMatch(/status\.ilike|priority\.ilike/);
  });
});
