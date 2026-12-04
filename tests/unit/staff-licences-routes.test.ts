import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The /api/licences routes (0129). Every read and write must run as the
// CALLER (callerClient) — the fake below applies 0129's RLS rule (own rows;
// an admin all), so a route that forgot to scope by the caller, or reached for
// the service role, fails here.

type Role = "admin" | "office" | "technician";
let caller: { userId: string; role: Role } = { userId: "tech-1", role: "technician" };

vi.mock("@/lib/api/guards", () => ({
  requireRole: async (_r: unknown, allowed: Role[]) =>
    allowed.includes(caller.role)
      ? { ok: true, userId: caller.userId, role: caller.role }
      : { ok: false, response: Response.json({ error: "Insufficient permissions" }, { status: 403 }) },
  requireAdmin: async () =>
    caller.role === "admin"
      ? { ok: true, userId: caller.userId, role: "admin" }
      : { ok: false, response: Response.json({ error: "Insufficient permissions" }, { status: 403 }) },
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));
const adminConstructed = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { adminConstructed(); return {}; } }));

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const L1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const L2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NEW = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let rows: Record<string, unknown>[] = [];
let profiles: Record<string, unknown>[] = [];
let tableMissing = false;
/** A database before 0137: no issued_on / issuer, and the bucket takes photos only. */
let before0137 = false;
let uploads: string[] = [];
let removed: string[] = [];

const visible = (r: Record<string, unknown>) => caller.role === "admin" || r.staff_id === caller.userId;

function client() {
  return {
    from(table: string) {
      const st: { action: string; payload?: Record<string, unknown>; eq: [string, unknown][]; cols?: string } = { action: "select", eq: [] };
      const filtered = () => {
        let rs = (table === "profiles" ? profiles : rows).filter((r) => table === "profiles" || visible(r));
        for (const [c, v] of st.eq) rs = rs.filter((r) => r[c] === v);
        return rs;
      };
      const run = () => {
        if (tableMissing && table === "staff_licences") return { data: null, error: { code: "PGRST205", message: "missing" } };
        if (before0137 && table === "staff_licences") {
          if (st.cols?.includes("issued_on")) return { data: null, error: { code: "42703", message: "column staff_licences.issued_on does not exist" } };
          if (st.payload && ("issued_on" in st.payload || "issuer" in st.payload)) {
            return { data: null, error: { code: "PGRST204", message: "Could not find the 'issued_on' column of 'staff_licences'" } };
          }
        }
        if (st.action === "insert") {
          const p = st.payload!;
          if (p.staff_id !== caller.userId && caller.role !== "admin") return { data: null, error: { code: "42501", message: "rls" } };
          if (rows.some((r) => r.id === p.id)) return { data: null, error: { code: "23505", message: "dup" } };
          if (p.photo_path && ["drivers_licence", "heavy_vehicle_licence"].includes(String(p.licence_type))) {
            return { data: null, error: { code: "23514", message: "Driver's and heavy vehicle licences are kept without a photo." } };
          }
          rows.push({ classes: [], photo_path: null, verified_at: null, verified_by: null, ...p });
          return { data: null, error: null };
        }
        const hit = filtered();
        if (st.action === "update") {
          hit.forEach((r) => Object.assign(r, st.payload));
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        if (st.action === "delete") {
          rows = rows.filter((r) => !hit.includes(r));
          return { data: hit.map((r) => ({ id: r.id })), error: null };
        }
        return { data: hit, error: null };
      };
      const chain: Record<string, unknown> = {};
      chain.select = (cols?: string) => {
        if (st.action === "select") st.cols = cols;
        return chain;
      };
      chain.order = () => chain;
      chain.eq = (c: string, v: unknown) => (st.eq.push([c, v]), chain);
      chain.insert = (p: Record<string, unknown>) => ((st.action = "insert"), (st.payload = p), Promise.resolve(run()));
      chain.update = (p: Record<string, unknown>) => ((st.action = "update"), (st.payload = p), chain);
      chain.delete = () => ((st.action = "delete"), chain);
      chain.maybeSingle = async () => {
        const a = run();
        return { ...a, data: Array.isArray(a.data) ? a.data[0] ?? null : a.data };
      };
      chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
      return chain;
    },
    storage: {
      from: () => ({
        upload: async (path: string, _b: unknown, opts?: { contentType?: string }) => {
          if (before0137 && opts?.contentType === "application/pdf") return { error: { message: "mime type application/pdf is not supported" } };
          if (!path.startsWith(`${caller.userId}/`) && caller.role !== "admin") return { error: { message: "rls" } };
          uploads.push(path);
          return { error: null };
        },
        remove: async (paths: string[]) => (removed.push(...paths), { error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
      }),
    },
  };
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => client() }));

import { GET, POST } from "@/app/api/licences/route";
import { PATCH, DELETE } from "@/app/api/licences/[id]/route";
import { GET as PHOTO_GET, POST as PHOTO_POST } from "@/app/api/licences/[id]/photo/route";
import { POST as VERIFY } from "@/app/api/licences/[id]/verify/route";

const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
function photoReq(id: string, bytes = JPEG) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "image/jpeg" }), "card.jpg");
  return new NextRequest(`http://localhost/api/licences/${id}/photo`, { method: "POST", body: form });
}

beforeEach(() => {
  caller = { userId: T1, role: "technician" };
  tableMissing = false;
  before0137 = false;
  uploads = [];
  removed = [];
  adminConstructed.mockClear();
  profiles = [
    { id: T1, full_name: "Tim Tech", role: "technician", is_active: true },
    { id: T2, full_name: "Tara Tech", role: "technician", is_active: true },
    { id: "gone", full_name: "Left", role: "technician", is_active: false },
  ];
  rows = [
    { id: L1, staff_id: T1, licence_type: "white_card", custom_name: null, classes: [], licence_number: "W1", expiry_date: null, photo_path: `${T1}/${L1}/1.jpg`, verified_at: null, verified_by: null },
    { id: L2, staff_id: T2, licence_type: "cpr", custom_name: null, classes: [], licence_number: "C2", expiry_date: "2027-01-01", photo_path: null, verified_at: null, verified_by: null },
    { id: "L3", staff_id: "gone", licence_type: "cpr", custom_name: null, classes: [], licence_number: null, expiry_date: null, photo_path: null, verified_at: null, verified_by: null },
  ];
});

describe("GET /api/licences", () => {
  it("gives a technician only their own", async () => {
    const res = await GET(json("/api/licences", "GET"));
    const body = await res.json();
    expect(body.licences.map((l: { id: string }) => l.id)).toEqual([L1]);
    expect(adminConstructed).not.toHaveBeenCalled();
  });

  it("gives an admin their own without ?all, and only themselves", async () => {
    caller = { userId: T2, role: "admin" };
    const body = await (await GET(json("/api/licences", "GET"))).json();
    expect(body.licences.map((l: { id: string }) => l.id)).toEqual([L2]);
  });

  it("refuses office and technicians the everyone list", async () => {
    caller = { userId: "o1", role: "office" };
    expect((await GET(json("/api/licences?all=1", "GET"))).status).toBe(403);
    caller = { userId: T1, role: "technician" };
    expect((await GET(json("/api/licences?all=1", "GET"))).status).toBe(403);
  });

  it("gives an admin every ACTIVE person's licences and the staff list", async () => {
    caller = { userId: "a1", role: "admin" };
    const body = await (await GET(json("/api/licences?all=1", "GET"))).json();
    expect(body.licences.map((l: { id: string }) => l.id).sort()).toEqual([L1, L2].sort());
    expect(body.staff.map((s: { id: string }) => s.id)).toEqual([T1, T2]);
  });

  it("says not ready before 0129", async () => {
    tableMissing = true;
    expect(await (await GET(json("/api/licences", "GET"))).json()).toEqual({ ready: false, licences: [] });
  });
});

describe("POST /api/licences", () => {
  it("adds the caller's own, and a retry answers the same row", async () => {
    const body = { id: NEW, type: "first_aid", number: "FA1", expiry: "2027-06-01" };
    const res = await POST(json("/api/licences", "POST", body));
    expect(res.status).toBe(200);
    expect((await res.json()).licence).toMatchObject({ id: NEW, staff_id: T1, licence_number: "FA1" });
    const again = await POST(json("/api/licences", "POST", body));
    expect(again.status).toBe(200);
    expect(rows.filter((r) => r.id === NEW)).toHaveLength(1);
  });

  it("saves the issue date and issuer, and still saves without them before 0137", async () => {
    let res = await POST(json("/api/licences", "POST", { id: NEW, type: "confined_space", issued: "2025-03-03", issuer: "ISN24" }));
    expect(res.status).toBe(200);
    expect(rows.find((r) => r.id === NEW)).toMatchObject({ issued_on: "2025-03-03", issuer: "ISN24" });

    before0137 = true;
    const other = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    res = await POST(json("/api/licences", "POST", { id: other, type: "first_aid", issuer: "RTO" }));
    expect(res.status).toBe(200);
    expect(rows.find((r) => r.id === other)).not.toHaveProperty("issuer");
    const list = await GET(json("/api/licences", "GET"));
    expect(list.status).toBe(200);
    expect((await list.json()).licences.length).toBeGreaterThan(0);
  });

  it("refuses a technician adding for someone else", async () => {
    const res = await POST(json("/api/licences", "POST", { type: "cpr", staffId: T2 }));
    expect(res.status).toBe(403);
  });

  it("lets an admin add for someone else", async () => {
    caller = { userId: "a1", role: "admin" };
    const res = await POST(json("/api/licences", "POST", { id: NEW, type: "cpr", staffId: T2 }));
    expect((await res.json()).licence.staff_id).toBe(T2);
  });

  it("answers a fixed sentence for a bad body", async () => {
    const res = await POST(json("/api/licences", "POST", { type: "other" }));
    expect(await res.json()).toEqual({ error: "Give the licence a name." });
  });
});

describe("PATCH / DELETE /api/licences/[id]", () => {
  it("a technician can't change or delete someone else's", async () => {
    expect((await PATCH(json(`/api/licences/${L2}`, "PATCH", { type: "cpr", number: "X" }), ctx(L2))).status).toBe(404);
    expect((await DELETE(json(`/api/licences/${L2}`, "DELETE"), ctx(L2))).status).toBe(404);
    expect(rows.find((r) => r.id === L2)?.licence_number).toBe("C2");
  });

  it("changing to a driver's licence drops the photo and its file", async () => {
    const res = await PATCH(json(`/api/licences/${L1}`, "PATCH", { type: "drivers_licence", classes: ["C"], number: "D1" }), ctx(L1));
    expect(res.status).toBe(200);
    expect(rows.find((r) => r.id === L1)?.photo_path).toBeNull();
    expect(removed).toEqual([`${T1}/${L1}/1.jpg`]);
  });

  it("deleting removes the row and its photo", async () => {
    expect((await DELETE(json(`/api/licences/${L1}`, "DELETE"), ctx(L1))).status).toBe(200);
    expect(rows.some((r) => r.id === L1)).toBe(false);
    expect(removed).toEqual([`${T1}/${L1}/1.jpg`]);
  });
});

describe("photo", () => {
  it("uploads to the owner's folder, then removes the old file", async () => {
    const res = await PHOTO_POST(photoReq(L1), ctx(L1));
    expect(res.status).toBe(200);
    expect(uploads[0]).toMatch(new RegExp(`^${T1}/${L1}/\\d+\\.jpg$`));
    expect(rows.find((r) => r.id === L1)?.photo_path).toBe(uploads[0]);
    expect(removed).toEqual([`${T1}/${L1}/1.jpg`]);
  });

  it("refuses a photo on a driver's licence", async () => {
    rows[0].licence_type = "drivers_licence";
    rows[0].photo_path = null;
    const res = await PHOTO_POST(photoReq(L1), ctx(L1));
    expect(res.status).toBe(400);
    expect(uploads).toEqual([]);
  });

  it("refuses something that isn't a photo or a PDF", async () => {
    const res = await PHOTO_POST(photoReq(L1, new TextEncoder().encode("PK\x03\x04 a zip")), ctx(L1));
    expect(res.status).toBe(415);
  });

  it("saves a PDF of the certificate as a .pdf", async () => {
    const res = await PHOTO_POST(photoReq(L1, new TextEncoder().encode("%PDF-1.7 certificate")), ctx(L1));
    expect(res.status).toBe(200);
    expect(uploads.at(-1)).toMatch(new RegExp(`^${T1}/${L1}/\\d+\\.pdf$`));
  });

  it("before 0137, a PDF is refused with a sentence and nothing is changed", async () => {
    before0137 = true;
    const res = await PHOTO_POST(photoReq(L1, new TextEncoder().encode("%PDF-1.7 certificate")), ctx(L1));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/PDFs can't be saved yet/);
  });

  it("a technician can't open or replace someone else's photo", async () => {
    rows[1].photo_path = `${T2}/${L2}/1.jpg`;
    expect((await PHOTO_GET(json(`/api/licences/${L2}/photo`, "GET"), ctx(L2))).status).toBe(404);
    expect((await PHOTO_POST(photoReq(L2), ctx(L2))).status).toBe(404);
  });

  it("an admin gets a signed link to anyone's photo", async () => {
    caller = { userId: "a1", role: "admin" };
    const body = await (await PHOTO_GET(json(`/api/licences/${L1}/photo`, "GET"), ctx(L1))).json();
    expect(body.url).toBe(`https://signed/${T1}/${L1}/1.jpg`);
  });
});

describe("verify", () => {
  it("is admin only", async () => {
    expect((await VERIFY(json(`/api/licences/${L1}/verify`, "POST", {}), ctx(L1))).status).toBe(403);
    caller = { userId: "o1", role: "office" };
    expect((await VERIFY(json(`/api/licences/${L1}/verify`, "POST", {}), ctx(L1))).status).toBe(403);
    caller = { userId: "a1", role: "admin" };
    const res = await VERIFY(json(`/api/licences/${L1}/verify`, "POST", { verified: true }), ctx(L1));
    expect(res.status).toBe(200);
    expect(rows[0].verified_by).toBe("a1");
    await VERIFY(json(`/api/licences/${L1}/verify`, "POST", { verified: false }), ctx(L1));
    expect(rows[0].verified_at).toBeNull();
  });
});
