// reads/myJobsActivity.ts: My Jobs drops a job the user actioned. Both paths
// must answer the same shape from the same rows: per job, the latest own
// day_finish / stage_complete note and (for those jobs only) the latest own
// work clock-on — ids and timestamps, nothing else.
const mockCalls: { table: string; method: string; args: unknown[] }[] = [];
let mockAnswers: Record<string, unknown> = {};

jest.mock("../../supabase", () => {
  function builder(table: string) {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order"]) {
      b[m] = (...args: unknown[]) => {
        mockCalls.push({ table, method: m, args });
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => unknown) => resolve(mockAnswers[table] ?? { data: [], error: null });
    return b;
  }
  return { supabase: { from: (table: string) => builder(table) } };
});

import { resetSourceForTests, setLocalReads, type LocalReads } from "./source";
import { listMyJobsActivity, SQL_MY_JOB_ACTIONS, SQL_MY_WORK_CLOCK_ONS } from "./myJobsActivity";

const NOTES = [
  { job_id: "j2", created_at: "2026-11-30T05:00:00Z" },
  { job_id: "j1", created_at: "2026-11-27T05:00:00Z" },
  { job_id: "j1", created_at: "2026-11-30T06:00:00Z" },
  { job_id: "other-job", created_at: "2026-11-30T06:00:00Z" },
];
const ENTRIES = [
  { job_id: "j1", clock_in: "2026-11-29T20:00:00Z" },
  { job_id: "j1", clock_in: "2026-11-30T20:00:00Z" },
  { job_id: "j3", clock_in: "2026-11-30T20:00:00Z" },
];
const EXPECTED = {
  actions: [
    { job_id: "j1", at: "2026-11-30T06:00:00Z" },
    { job_id: "j2", at: "2026-11-30T05:00:00Z" },
  ],
  clockOns: [{ job_id: "j1", clock_in: "2026-11-30T20:00:00Z" }],
};

afterEach(() => {
  resetSourceForTests();
  mockCalls.length = 0;
  mockAnswers = {};
});

describe("listMyJobsActivity", () => {
  it("local: the user's own notes and work clock-ons, latest per listed job", async () => {
    const getAll = jest.fn((sql: string) => Promise.resolve(sql === SQL_MY_JOB_ACTIONS ? NOTES : ENTRIES));
    setLocalReads({ hasSynced: () => true, role: () => "technician", getAll, getOptional: jest.fn() } as unknown as LocalReads);

    await expect(listMyJobsActivity("me", ["j1", "j2", "j3"])).resolves.toEqual(EXPECTED);
    expect(getAll.mock.calls).toEqual([
      [SQL_MY_JOB_ACTIONS, ["me"]],
      [SQL_MY_WORK_CLOCK_ONS, ["me"]],
    ]);
    expect(SQL_MY_JOB_ACTIONS).toMatch(/author_id = \?/);
    expect(SQL_MY_JOB_ACTIONS).toMatch(/'day_finish', 'stage_complete'/);
    expect(SQL_MY_WORK_CLOCK_ONS).toMatch(/staff_id = \? AND entry_type = 'work'/);
    expect(mockCalls).toEqual([]);
  });

  it("remote: the same filters as the caller, and the same shape", async () => {
    mockAnswers = {
      job_notes: { data: NOTES.filter((n) => n.job_id !== "other-job"), error: null },
      time_entries: { data: ENTRIES.filter((e) => e.job_id === "j1"), error: null },
    };
    await expect(listMyJobsActivity("me", ["j1", "j2", "j3"])).resolves.toEqual(EXPECTED);
    expect(mockCalls).toEqual([
      { table: "job_notes", method: "select", args: ["job_id, created_at"] },
      { table: "job_notes", method: "eq", args: ["author_id", "me"] },
      { table: "job_notes", method: "in", args: ["source", ["day_finish", "stage_complete"]] },
      { table: "job_notes", method: "in", args: ["job_id", ["j1", "j2", "j3"]] },
      { table: "job_notes", method: "order", args: ["created_at", { ascending: false }] },
      // Clock-ons only for the jobs that were actioned.
      { table: "time_entries", method: "select", args: ["job_id, clock_in"] },
      { table: "time_entries", method: "eq", args: ["staff_id", "me"] },
      { table: "time_entries", method: "eq", args: ["entry_type", "work"] },
      { table: "time_entries", method: "in", args: ["job_id", ["j1", "j2"]] },
      { table: "time_entries", method: "order", args: ["clock_in", { ascending: false }] },
    ]);
  });

  it("remote: nothing actioned = no clock-on read; a failure throws", async () => {
    await expect(listMyJobsActivity("me", ["j1"])).resolves.toEqual({ actions: [], clockOns: [] });
    expect(mockCalls.some((c) => c.table === "time_entries")).toBe(false);
    mockAnswers = { job_notes: { data: null, error: { message: "offline", code: "0" } } };
    await expect(listMyJobsActivity("me", ["j1"])).rejects.toThrow();
  });

  it("remote: no jobs = no request", async () => {
    await expect(listMyJobsActivity("me", [])).resolves.toEqual({ actions: [], clockOns: [] });
    expect(mockCalls).toEqual([]);
  });
});
