import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The directors' weekly email goes once per pay week: only when the week is
// ready (timesheets approved), only to active directors, and never twice.

const send = vi.fn();
const inserted: unknown[] = [];
let alreadySent = false;
let ready = true;
let directors = ["director@example.test"];

vi.mock("@/lib/api/guards", () => ({ requireCronSecret: () => ({ ok: true }) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/resend", () => ({ getResend: () => ({ emails: { send: (...a: unknown[]) => send(...a) } }), getFromAddress: () => "from@example.test", getReplyTo: () => "reply@example.test" }));
vi.mock("@/lib/env", () => ({ appUrl: () => "https://example.test" }));
vi.mock("@/lib/xero-hours-sync", () => ({ syncHoursFromXero: vi.fn(async () => ({})), HoursAccessError: class extends Error {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: alreadySent ? { period_start: "2026-12-14" } : null, error: null });
      c.insert = async (row: unknown) => (inserted.push(row), { error: null });
      return c;
    },
  }),
}));

const report = {
  period: { start: "2026-12-14", end: "2026-12-20" },
  people: [],
  problems: [],
  unmatchedStaff: [],
  totals: { paid: 40, work: 38, leave: 2, holiday: 0, job: 34, nonJob: 1, gap: 4, gapPct: 10.5, gapDollars: 200 },
};
vi.mock("@/lib/hours-gap-data", () => ({
  loadHoursGapWeeks: vi.fn(async () => ({ ok: true, current: report, recentlyOnTimesheets: new Set(["e1"]) })),
  loadDirectorEmails: vi.fn(async () => directors),
}));
vi.mock("@/lib/hours-gap", async (orig) => ({ ...(await orig<object>()), periodReadyToEmail: () => ready }));

import { GET } from "@/app/api/reports/hours-gap-weekly/route";
const call = async () => (await GET(new NextRequest("http://localhost/api/reports/hours-gap-weekly"))).json();

beforeEach(() => {
  send.mockReset().mockResolvedValue({ error: null });
  inserted.length = 0;
  alreadySent = false;
  ready = true;
  directors = ["director@example.test"];
});

describe("hours gap weekly email", () => {
  it("emails the directors and records the week", async () => {
    expect(await call()).toMatchObject({ emailed: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: ["director@example.test"] });
    expect(inserted).toEqual([{ period_start: "2026-12-14" }]);
  });

  it("never twice for the same week", async () => {
    alreadySent = true;
    expect(await call()).toMatchObject({ emailed: false, alreadySent: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("waits until the week's timesheets are approved", async () => {
    ready = false;
    expect(await call()).toMatchObject({ emailed: false, waiting: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("no directors, no email (and the week stays unsent)", async () => {
    directors = [];
    expect(await call()).toMatchObject({ emailed: false, noDirectors: true });
    expect(inserted).toEqual([]);
  });
});
