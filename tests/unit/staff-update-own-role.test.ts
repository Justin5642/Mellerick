import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Last-admin guard (18 Dec 2026 auth audit): /api/staff/update refuses a change
// to the caller's OWN role, so an admin can't demote themselves — the last
// admin included. Other fields on their own row, and other people's roles,
// still save.

const updates: Record<string, unknown>[] = [];
let storedRole = "admin";

vi.mock("@/lib/api/guards", () => ({
  requireAdmin: vi.fn(async () => ({ ok: true, userId: "me" })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    auth: { admin: { updateUserById: vi.fn(async () => ({ error: null })) } },
    from: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.single = vi.fn(async () => ({ data: { role: storedRole, email: "a@b.com" }, error: null }));
      chain.update = vi.fn((row: Record<string, unknown>) => {
        updates.push(row);
        return { eq: vi.fn(async () => ({ error: null })) };
      });
      return chain;
    }),
  })),
}));

import { POST } from "@/app/api/staff/update/route";

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost/api/staff/update", { method: "POST", body: JSON.stringify(body) })
  );
}

const base = { full_name: "Pat", email: "a@b.com", phone: "" };

describe("/api/staff/update — your own role", () => {
  beforeEach(() => {
    updates.length = 0;
    storedRole = "admin";
  });

  it("refuses an admin demoting themselves, and saves nothing", async () => {
    const res = await post({ ...base, id: "me", role: "office" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/own role/);
    expect(updates).toHaveLength(0);
  });

  it("still saves your own name/phone when the role is unchanged", async () => {
    const res = await post({ ...base, id: "me", role: "admin", full_name: "Pat Smith" });
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ full_name: "Pat Smith", role: "admin" });
  });

  it("lets an admin change someone else's role", async () => {
    const res = await post({ ...base, id: "someone-else", role: "office" });
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ role: "office" });
  });
});
