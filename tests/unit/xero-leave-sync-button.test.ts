import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { leaveSyncSummary } from "@/lib/xero-leave-sync-summary";

// "Sync leave from Xero" (Justin, 17 Dec 2026): pressed by the office, no timer.

const requireOfficeOrAdmin = vi.fn();
const adminConstructed = vi.fn();
const syncLeaveFromXero = vi.fn();

vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => requireOfficeOrAdmin(...a) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => (adminConstructed(), {}) }));
vi.mock("@/lib/xero-leave-sync", () => ({ syncLeaveFromXero: (...a: unknown[]) => syncLeaveFromXero(...a) }));
vi.mock("@/lib/xero-payroll-import", () => ({ PayrollAccessError: class PayrollAccessError extends Error {} }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));

const req = () => new NextRequest("http://x/api/xero/sync-leave", { method: "POST" });
const counts = { people: 8, added: 3, updated: 1, removed: 0, skippedUnpaid: 0 };

beforeEach(() => {
  requireOfficeOrAdmin.mockReset();
  adminConstructed.mockReset();
  syncLeaveFromXero.mockReset();
});

describe("POST /api/xero/sync-leave", () => {
  it("refuses a technician before touching the service role", async () => {
    requireOfficeOrAdmin.mockResolvedValue({ ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) });
    const { POST } = await import("@/app/api/xero/sync-leave/route");
    const res = await POST(req());
    expect(res.status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
    expect(syncLeaveFromXero).not.toHaveBeenCalled();
  });

  it("syncs for office/admin and answers the counts", async () => {
    requireOfficeOrAdmin.mockResolvedValue({ ok: true });
    syncLeaveFromXero.mockResolvedValue(counts);
    const { POST } = await import("@/app/api/xero/sync-leave/route");
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(counts);
  });

  it("says plainly when Xero isn't connected, and hides other errors", async () => {
    requireOfficeOrAdmin.mockResolvedValue({ ok: true });
    syncLeaveFromXero.mockRejectedValueOnce(new Error("Xero not connected"));
    const { POST } = await import("@/app/api/xero/sync-leave/route");
    let res = await POST(req());
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/connect it in Settings/);
    syncLeaveFromXero.mockRejectedValueOnce(new Error("relation staff_leave secret detail"));
    res = await POST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/relation|secret/);
  });

  it("has no GET (no cron) and no timer in vercel.json", async () => {
    const mod = await import("@/app/api/xero/sync-leave/route");
    expect("GET" in mod).toBe(false);
    expect(readFileSync("vercel.json", "utf8")).not.toContain("/api/xero/sync-leave");
  });
});

describe("leaveSyncSummary", () => {
  it("names what changed", () => {
    expect(leaveSyncSummary(counts)).toEqual({ message: "Leave from Xero: 3 added, 1 updated (8 people matched).", warning: null });
  });
  it("says up to date when nothing changed", () => {
    expect(leaveSyncSummary({ ...counts, added: 0, updated: 0, people: 1 }).message).toBe("Leave is up to date with Xero (1 person matched).");
  });
  it("warns that unpaid leave needs 0141", () => {
    expect(leaveSyncSummary({ ...counts, skippedUnpaid: 2 }).warning).toMatch(/2 unpaid leave entries .*0141/);
  });
});
