import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";

// Hours gap routes (0145 — a draft, not applied yet): who may call them, and
// that a refused call never reaches the service role or Xero. Office answers
// carry hours and counts only.

const requireOfficeOrAdmin = vi.fn();
const requireAdmin = vi.fn();
const requireCronSecret = vi.fn();
const adminConstructed = vi.fn();
const sync = vi.fn();
const callerUpdates: { table: string; payload: unknown }[] = [];
let callerUpdateRows: unknown[] = [{ id: true }];

vi.mock("@/lib/api/guards", () => ({
  requireOfficeOrAdmin: (...a: unknown[]) => requireOfficeOrAdmin(...a),
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
  requireCronSecret: (...a: unknown[]) => requireCronSecret(...a),
}));

function chain(onWrite?: (table: string, payload: unknown) => void, table = "") {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order", "limit"]) c[m] = vi.fn(() => c);
  c.update = vi.fn((p: unknown) => (onWrite?.(table, p), c));
  c.upsert = vi.fn((p: unknown) => (onWrite?.(table, p), c));
  c.insert = vi.fn((p: unknown) => (onWrite?.(table, p), c));
  c.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
  c.then = (r: (v: unknown) => unknown) => r({ data: callerUpdateRows, error: null });
  return c;
}

vi.mock("@/lib/api/caller-client", () => ({
  callerClient: vi.fn(async () => ({ from: (t: string) => chain((table, payload) => callerUpdates.push({ table, payload }), t) })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => {
    adminConstructed();
    return { from: (t: string) => chain(undefined, t) };
  }),
}));
vi.mock("@/lib/xero-hours-sync", async (orig) => {
  const real = await orig<typeof import("@/lib/xero-hours-sync")>();
  return { ...real, syncHoursFromXero: (...a: unknown[]) => sync(...a) };
});
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));

import { POST as syncPost } from "@/app/api/hours-gap/sync/route";
import { POST as linkPost } from "@/app/api/hours-gap/link/route";
import { PATCH as settingsPatch } from "@/app/api/hours-gap/settings/route";
import { GET as weeklyGet } from "@/app/api/reports/hours-gap-weekly/route";
import { HoursAccessError, HOURS_SCOPE_SENTENCE } from "@/lib/xero-hours-sync";

const DENIED = { ok: false as const, response: new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 }) };
const OK = { ok: true as const, userId: "u1", role: "office" };
const req = (body?: unknown, method = "POST") =>
  new NextRequest("http://localhost/api/x", { method, body: body ? JSON.stringify(body) : undefined, headers: body ? { "content-type": "application/json" } : undefined });

const MONEY = /rate|wage|salary|cost|price|amount|dollar|\$/i;

beforeEach(() => {
  vi.clearAllMocks();
  callerUpdates.length = 0;
  callerUpdateRows = [{ id: true }];
});

describe("POST /api/hours-gap/sync", () => {
  it("a technician is refused before the service role or Xero", async () => {
    requireOfficeOrAdmin.mockResolvedValue(DENIED);
    const res = await syncPost(req());
    expect(res.status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("office gets counts only — no money keys", async () => {
    requireOfficeOrAdmin.mockResolvedValue(OK);
    sync.mockResolvedValue({ employees: 3, matched: 2, timesheetDays: 10, payRuns: 1, payslipsRead: 2, payslipsLeft: 0 });
    const res = await syncPost(req());
    expect(res.status).toBe(200);
    for (const k of Object.keys(await res.json())) expect(k).not.toMatch(MONEY);
  });

  it("missing Xero scopes answer the reconnect sentence", async () => {
    requireOfficeOrAdmin.mockResolvedValue(OK);
    sync.mockRejectedValue(new HoursAccessError());
    const res = await syncPost(req());
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(HOURS_SCOPE_SENTENCE);
  });
});

describe("POST /api/hours-gap/link", () => {
  it("office (not admin) is refused", async () => {
    requireAdmin.mockResolvedValue(DENIED);
    const res = await linkPost(req({ xeroEmployeeId: "e1", staffId: "00000000-0000-0000-0000-000000000001" }));
    expect(res.status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
    expect(callerUpdates).toEqual([]);
  });

  it("an admin's pairing is written as the caller first", async () => {
    requireAdmin.mockResolvedValue({ ...OK, role: "admin" });
    const res = await linkPost(req({ xeroEmployeeId: "e1", staffId: "00000000-0000-0000-0000-000000000001" }));
    expect(res.status).toBe(200);
    expect(callerUpdates.map((u) => u.table)).toEqual(["staff_cost_profiles", "staff_cost_profiles"]);
  });

  it("refuses a bad staff id", async () => {
    requireAdmin.mockResolvedValue({ ...OK, role: "admin" });
    expect((await linkPost(req({ xeroEmployeeId: "e1", staffId: "nope" }))).status).toBe(400);
  });
});

describe("PATCH /api/hours-gap/settings", () => {
  it("a technician is refused", async () => {
    requireOfficeOrAdmin.mockResolvedValue(DENIED);
    expect((await settingsPatch(req({ flagPct: 5 }, "PATCH"))).status).toBe(403);
  });

  it("a write RLS filtered out (not the director) is answered as not allowed", async () => {
    requireOfficeOrAdmin.mockResolvedValue(OK);
    callerUpdateRows = [];
    const res = await settingsPatch(req({ onCostPct: 30 }, "PATCH"));
    expect(res.status).toBe(403);
    expect(callerUpdates[0].table).toBe("hours_gap_director_settings");
  });
});

describe("GET /api/reports/hours-gap-weekly", () => {
  it("without the cron secret nothing runs", async () => {
    requireCronSecret.mockReturnValue(DENIED);
    const res = await weeklyGet(new NextRequest("http://localhost/api/reports/hours-gap-weekly"));
    expect(res.status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it("is a daily cron in vercel.json", () => {
    expect(readFileSync("vercel.json", "utf8")).toContain("/api/reports/hours-gap-weekly");
  });
});
