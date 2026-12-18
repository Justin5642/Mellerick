import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The overhead calculator's write routes (/api/overhead/*) change overhead
// lines, company cost rates and employee wages — payroll data. They are admin
// only: office and technicians get 403, anonymous 401, and on refusal the
// caller-scoped client is never even built, so nothing is read or written.
// RLS (0014; 0142, a draft, not applied yet) refuses them too; this pins the
// in-code half.

const serverGetUser = vi.fn();
const callerClientMock = vi.fn();
let profileRole: string | null = null;
let profileActive: boolean | null = true;

function profileChain() {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.single = vi.fn(async () => ({ data: profileRole ? { role: profileRole, is_active: profileActive } : null, error: null }));
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: serverGetUser }, from: vi.fn(profileChain) })),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn(() => ({ auth: { getUser: vi.fn() }, from: vi.fn(profileChain) })) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ from: vi.fn(profileChain) })) }));
vi.mock("@/lib/api/caller-client", () => ({
  callerClient: vi.fn(async () => {
    callerClientMock();
    throw new Error("caller client must not be built for a refused caller");
  }),
}));

import { POST as itemsPOST, PATCH as itemsPATCH } from "@/app/api/overhead/items/route";
import { PATCH as settingsPATCH } from "@/app/api/overhead/settings/route";
import { PATCH as employeesPATCH } from "@/app/api/overhead/employees/route";
import { POST as snapshotPOST } from "@/app/api/overhead/snapshot/route";

const ID = "11111111-1111-1111-1111-111111111111";

function req(method: string, body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/overhead/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
}

const ROUTES: [string, (r: NextRequest) => Promise<Response>, string, Record<string, unknown>][] = [
  ["POST items", itemsPOST, "POST", { category: "Insurance", name: "Public liability", annual_amount: 1000 }],
  ["PATCH items", itemsPATCH, "PATCH", { id: ID, annual_amount: 1000 }],
  ["PATCH settings", settingsPATCH, "PATCH", { super_rate: 12 }],
  ["PATCH employees", employeesPATCH, "PATCH", { staff_id: ID, hourly_rate: 40 }],
  ["POST snapshot", snapshotPOST, "POST", {}],
];

beforeEach(() => {
  vi.clearAllMocks();
  profileRole = null;
  profileActive = true;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://unit-test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
});

describe.each(ROUTES)("%s — admin only", (_name, handler, method, body) => {
  it("rejects an unauthenticated caller with 401", async () => {
    serverGetUser.mockResolvedValue({ data: { user: null } });
    expect((await handler(req(method, body))).status).toBe(401);
    expect(callerClientMock).not.toHaveBeenCalled();
  });

  for (const [who, role, active] of [
    ["a technician", "technician", true],
    ["office staff", "office", true],
    ["a caller with no profile", null, true],
    ["a deactivated admin", "admin", false],
  ] as const) {
    it(`rejects ${who} with 403 and touches no data`, async () => {
      serverGetUser.mockResolvedValue({ data: { user: { id: "u1" } } });
      profileRole = role;
      profileActive = active;
      expect((await handler(req(method, body))).status).toBe(403);
      expect(callerClientMock).not.toHaveBeenCalled();
    });
  }
});

describe("bad input is refused before any write", () => {
  beforeEach(() => {
    serverGetUser.mockResolvedValue({ data: { user: { id: "u1" } } });
    profileRole = "admin";
  });

  it("refuses a negative overhead amount", async () => {
    const res = await itemsPOST(req("POST", { category: "Insurance", name: "X", annual_amount: -5 }));
    expect(res.status).toBe(400);
    expect(callerClientMock).not.toHaveBeenCalled();
  });

  it("refuses a line change without an id", async () => {
    const res = await itemsPATCH(req("PATCH", { annual_amount: 5 }));
    expect(res.status).toBe(400);
    expect(callerClientMock).not.toHaveBeenCalled();
  });

  it("refuses a super rate over 100%", async () => {
    const res = await settingsPATCH(req("PATCH", { super_rate: 120 }));
    expect(res.status).toBe(400);
    expect(callerClientMock).not.toHaveBeenCalled();
  });
});
