import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { badgeText, backflowDueCount, loadNavBadges } from "@/lib/nav-badges";

describe("badgeText", () => {
  it("shows 1–9, then 9+, nothing for 0 or unknown", () => {
    expect(badgeText(3)).toBe("3");
    expect(badgeText(12)).toBe("9+");
    expect(badgeText(0)).toBeNull();
    expect(badgeText(null)).toBeNull();
  });
});

describe("backflowDueCount", () => {
  it("counts overdue and due-soon devices, not ok or untested ones", () => {
    const longAgo = "2020-01-01";
    const recent = new Date().toISOString().slice(0, 10);
    expect(
      backflowDueCount([
        { test_frequency_months: 12, backflow_tests: [{ test_date: longAgo }] },
        { test_frequency_months: 12, backflow_tests: [{ test_date: recent }] },
        { test_frequency_months: 12, backflow_tests: [] },
      ])
    ).toBe(1);
  });
});

function fakeDb(counts: Record<string, { count: number | null; error: unknown }>, devices: unknown[] | null) {
  const selects: string[] = [];
  return {
    selects,
    from(table: string) {
      const chain: Record<string, unknown> = {};
      let head = false;
      chain.select = (cols: string, opts?: { head?: boolean }) => {
        selects.push(`${table}:${cols}`);
        head = !!opts?.head;
        return chain;
      };
      for (const m of ["eq", "order", "limit", "is", "in"]) chain[m] = () => chain;
      chain.then = (res: (v: unknown) => unknown) =>
        Promise.resolve(head ? counts[table] ?? { count: null, error: { code: "42P01", message: "missing" } } : { data: devices, error: devices ? null : { message: "no" } }).then(res);
      return chain;
    },
  };
}

describe("loadNavBadges", () => {
  it("adds jobs and variations for Approvals; null on a failed read", async () => {
    const db = fakeDb({ jobs: { count: 2, error: null }, job_variations: { count: 3, error: null }, invoices: { count: null, error: { message: "x" } } }, []);
    const b = await loadNavBadges(db as never);
    expect(b["/dashboard/approvals"]).toBe(5);
    expect(b["/dashboard/invoices"]).toBeNull();
    expect(b["/dashboard/backflow"]).toBe(0);
  });
  it("adds extra work waiting on the office (0144); none before it", async () => {
    const db = fakeDb({ jobs: { count: 1, error: null }, job_variations: { count: 1, error: null }, invoices: { count: 0, error: null }, extra_work_entries: { count: 4, error: null } }, []);
    expect((await loadNavBadges(db as never))["/dashboard/approvals"]).toBe(6);
  });
  it("selects no money column", async () => {
    const db = fakeDb({ jobs: { count: 0, error: null }, job_variations: { count: 0, error: null }, invoices: { count: 0, error: null } }, []);
    await loadNavBadges(db as never);
    expect(db.selects.join(" ")).not.toMatch(/amount|total|rate|value|price|cost/i);
  });
});

// ---- route
const guard = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => guard(...a) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));
const adminMade = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => (adminMade(), {}) }));
vi.mock("@/lib/api/caller-client", () => ({
  callerClient: async () => fakeDb({ jobs: { count: 1, error: null }, job_variations: { count: 0, error: null }, invoices: { count: 4, error: null } }, []),
}));
import { GET } from "@/app/api/nav-badges/route";

describe("GET /api/nav-badges", () => {
  beforeEach(() => guard.mockReset());
  it("refuses technicians", async () => {
    guard.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await GET(new NextRequest("http://x/api/nav-badges"))).status).toBe(403);
  });
  it("answers counts as the caller, cached briefly", async () => {
    guard.mockResolvedValue({ ok: true, userId: "o", role: "office" });
    const res = await GET(new NextRequest("http://x/api/nav-badges"));
    expect(res.headers.get("cache-control")).toContain("max-age=120");
    expect((await res.json()).badges).toEqual({ "/dashboard/approvals": 1, "/dashboard/invoices": 4, "/dashboard/backflow": 0 });
    expect(adminMade).not.toHaveBeenCalled();
  });
});
