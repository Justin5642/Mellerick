import { describe, expect, it } from "vitest";
import { EMPTY_JOB_FILTERS, crewWith, hasPickedFilters, jobFiltersQuery, jobsCsv, parseJobFilters, scheduledRange } from "@/lib/jobs-filters";

const TECH = "0b0b0b0b-0000-4000-8000-000000000001";

describe("parseJobFilters", () => {
  it("keeps valid values", () => {
    const f = parseJobFilters(new URLSearchParams(`q=drain&status=on_hold&priority=urgent&tech=${TECH}&from=2026-12-01&to=2026-12-31`), { office: true });
    expect(f).toEqual({ q: "drain", status: "on_hold", priority: "urgent", tech: TECH, from: "2026-12-01", to: "2026-12-31" });
  });
  it("drops unknown or malformed values", () => {
    const f = parseJobFilters({ status: "done", priority: "meh", tech: "bob", from: "1/12/2026" }, { office: true });
    expect(f).toEqual(EMPTY_JOB_FILTERS);
  });
  it("drops technician and dates for non-office viewers", () => {
    const f = parseJobFilters({ status: "pending", tech: TECH, from: "2026-12-01" }, { office: false });
    expect(f).toEqual({ ...EMPTY_JOB_FILTERS, status: "pending" });
  });
});

describe("jobFiltersQuery", () => {
  it("round-trips and leaves empties out", () => {
    const f = { ...EMPTY_JOB_FILTERS, status: "scheduled", q: " pipe " };
    expect(jobFiltersQuery(f)).toBe("?q=pipe&status=scheduled");
    expect(jobFiltersQuery(EMPTY_JOB_FILTERS)).toBe("");
  });
});

describe("hasPickedFilters", () => {
  it("ignores the search box", () => {
    expect(hasPickedFilters({ ...EMPTY_JOB_FILTERS, q: "x" })).toBe(false);
    expect(hasPickedFilters({ ...EMPTY_JOB_FILTERS, to: "2026-12-01" })).toBe(true);
  });
});

describe("scheduledRange", () => {
  it("Melbourne days, `to` inclusive", () => {
    // AEDT (UTC+11): 1 Dec 00:00 = 30 Nov 13:00Z; the day after 31 Dec = 31 Dec 13:00Z.
    expect(scheduledRange({ from: "2026-12-01", to: "2026-12-31" })).toEqual({ gte: "2026-11-30T13:00:00.000Z", lt: "2026-12-31T13:00:00.000Z" });
  });
  it("swaps a backwards range; open ends stay open", () => {
    expect(scheduledRange({ from: "2026-12-31", to: "2026-12-01" }).gte).toBe("2026-11-30T13:00:00.000Z");
    expect(scheduledRange({ from: "", to: "" })).toEqual({ gte: null, lt: null });
  });
});

describe("crewWith", () => {
  it("adds once", () => {
    expect(crewWith(["a"], "b")).toEqual(["a", "b"]);
    expect(crewWith(["a", "b"], "b")).toEqual(["a", "b"]);
  });
});

describe("jobsCsv", () => {
  const rows = [
    { job_number: 1201, title: 'Drain, "urgent"', status: "in_progress", priority: "high", scheduled_start: "2026-12-18T20:00:00Z", customers: { name: "=cmd()" } },
  ];
  it("quotes, escapes and neutralises formulas", () => {
    expect(jobsCsv(rows, () => "19 Dec", true)).toBe(
      'Job,Title,Customer,Status,Priority,Scheduled\r\n#1201,"Drain, ""urgent""",\'=cmd(),in progress,high,19 Dec'
    );
  });
  it("leaves dates out for non-office", () => {
    expect(jobsCsv(rows, () => "x", false).split("\r\n")[0]).toBe("Job,Title,Customer,Status,Priority");
  });
});
