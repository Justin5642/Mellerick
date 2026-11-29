import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// /api/schedule/sick-day — office AND admin may mark someone sick; the write
// uses the service role (staff_leave is admin-only by RLS) only AFTER the
// office/admin guard. Fixed sentences out.

const requireOfficeOrAdmin = vi.fn();
const adminConstructed = vi.fn();

type Row = Record<string, unknown>;
let profiles: Row[] = [];
let leave: Row[] = [];
const inserts: Row[] = [];
const deleted: string[] = [];
let readError: { code?: string; message: string } | null = null;

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let mode: "select" | "delete" = "select";
  const source = () => (table === "profiles" ? profiles : leave);
  const run = () => {
    if (readError && mode === "select" && table === "staff_leave") return { data: null, error: readError };
    const rows = source().filter((r) => filters.every((f) => f(r)));
    if (mode === "delete") {
      for (const r of rows) deleted.push(String(r.id));
      leave = leave.filter((r) => !rows.includes(r));
      return { data: null, error: null };
    }
    return { data: rows, error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain),
    lte: (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), chain),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), chain),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), chain),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), chain),
    delete: () => ((mode = "delete"), chain),
    maybeSingle: async () => {
      const res = run();
      return { data: (res.data as Row[] | null)?.[0] ?? null, error: res.error };
    },
    insert: (row: Row) => ({
      select: () => ({
        single: async () => {
          const withId = { id: `new-${inserts.length + 1}`, ...row };
          inserts.push(withId);
          leave.push(withId);
          return { data: { id: withId.id }, error: null };
        },
      }),
    }),
    then: (resolve: (v: unknown) => unknown) => resolve(run()),
  };
  return chain;
}

vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => requireOfficeOrAdmin(...a) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    adminConstructed();
    return { from: (t: string) => query(t) };
  },
}));

import { POST, DELETE } from "@/app/api/schedule/sick-day/route";
import { dateKeyInBusinessTZ, shiftDateKey } from "@/lib/date";

const today = dateKeyInBusinessTZ(new Date());
const post = (body: unknown) => POST(new NextRequest("http://localhost/api/schedule/sick-day", { method: "POST", body: JSON.stringify(body) }));
const del = (body: unknown) => DELETE(new NextRequest("http://localhost/api/schedule/sick-day", { method: "DELETE", body: JSON.stringify(body) }));
const office = () => requireOfficeOrAdmin.mockResolvedValue({ ok: true, userId: "office-1", role: "office" });

beforeEach(() => {
  vi.clearAllMocks();
  profiles = [{ id: "dave", is_active: true }, { id: "gone", is_active: false }];
  leave = [];
  inserts.length = 0;
  deleted.length = 0;
  readError = null;
});

describe("POST /api/schedule/sick-day", () => {
  it("refuses a technician before touching the database", async () => {
    requireOfficeOrAdmin.mockResolvedValue({ ok: false, response: new Response("{}", { status: 403 }) });
    expect((await post({ staffId: "dave", date: today })).status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it("lets office mark someone sick for the whole day", async () => {
    office();
    const res = await post({ staffId: "dave", date: today });
    expect(res.status).toBe(200);
    expect((await res.json()).existing).toBe(false);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ staff_id: "dave", leave_type: "sick", start_date: today, end_date: today, hours: 7.6, created_by: "office-1" });
  });

  it("is idempotent", async () => {
    office();
    await post({ staffId: "dave", date: today });
    const again = await post({ staffId: "dave", date: today });
    expect(again.status).toBe(200);
    const body = await again.json();
    expect(body.existing).toBe(true);
    expect(body.leaveId).toBe("new-1");
    expect(inserts).toHaveLength(1);
  });

  it("refuses bad input and inactive staff with fixed sentences", async () => {
    office();
    expect((await post({ staffId: "dave", date: "2026-02-30" })).status).toBe(400);
    expect((await post({ staffId: "dave", date: shiftDateKey(today, -61) })).status).toBe(400);
    expect((await post({ date: today })).status).toBe(400);
    expect((await post({ staffId: "gone", date: today })).status).toBe(404);
    expect((await post({ staffId: "nobody", date: today })).status).toBe(404);
    expect(inserts).toEqual([]);
  });

  it("refuses a day already on other leave", async () => {
    office();
    leave = [{ id: "a1", staff_id: "dave", start_date: today, end_date: today, hours: 7.6, start_time: null, end_time: null, leave_type: "annual" }];
    const res = await post({ staffId: "dave", date: today });
    expect(res.status).toBe(409);
    expect(inserts).toEqual([]);
  });

  it("answers 409 before 0112, never the database text", async () => {
    office();
    readError = { code: "42703", message: "column staff_leave.start_time does not exist" };
    const res = await post({ staffId: "dave", date: today });
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).not.toMatch(/column/);
  });
});

describe("DELETE /api/schedule/sick-day", () => {
  it("refuses a technician", async () => {
    requireOfficeOrAdmin.mockResolvedValue({ ok: false, response: new Response("{}", { status: 403 }) });
    expect((await del({ staffId: "dave", date: today })).status).toBe(403);
    expect(adminConstructed).not.toHaveBeenCalled();
  });

  it("removes a one-day sick day by person and date", async () => {
    office();
    leave = [{ id: "s1", staff_id: "dave", start_date: today, end_date: today, hours: 7.6, start_time: null, end_time: null, leave_type: "sick", xero_leave_application_id: null }];
    const res = await del({ staffId: "dave", date: today });
    expect(res.status).toBe(200);
    expect(deleted).toEqual(["s1"]);
  });

  it("refuses multi-day sick leave, other types and Xero imports", async () => {
    office();
    leave = [{ id: "m1", staff_id: "dave", start_date: today, end_date: shiftDateKey(today, 2), hours: 22.8, start_time: null, end_time: null, leave_type: "sick" }];
    expect((await del({ staffId: "dave", date: today })).status).toBe(409);
    leave = [{ id: "a1", staff_id: "dave", start_date: today, end_date: today, hours: 7.6, start_time: null, end_time: null, leave_type: "annual" }];
    expect((await del({ leaveId: "a1" })).status).toBe(409);
    expect((await del({ staffId: "dave", date: today })).status).toBe(404);
    leave = [{ id: "x1", staff_id: "dave", start_date: today, end_date: today, hours: 7.6, start_time: null, end_time: null, leave_type: "sick", xero_leave_application_id: "xero-1" }];
    expect((await del({ staffId: "dave", date: today })).status).toBe(409);
    expect(deleted).toEqual([]);
  });

  it("says when there is nothing to remove", async () => {
    office();
    expect((await del({ staffId: "dave", date: today })).status).toBe(404);
    expect((await del({})).status).toBe(400);
  });
});
