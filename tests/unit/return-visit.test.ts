import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  nextWorkingDay,
  returnRequestSummary,
  validateReturnRequest,
  wantedOnLabel,
} from "@/lib/return-visit";
import { returnScheduleHref } from "@/lib/return-visit-data";

// Return visit requests (4 Dec 2026; migration 0138, a draft until applied).

describe("rules", () => {
  it("needs a known reason", () => {
    expect(validateReturnRequest({ reason: "lunch" }).ok).toBe(false);
    expect(validateReturnRequest({ reason: "not_finished" })).toEqual({ ok: true, reason: "not_finished", wantedOn: null, note: null, poNeeded: false });
  });
  it("Other needs a note; notes are trimmed and capped", () => {
    expect(validateReturnRequest({ reason: "other", note: "  " }).ok).toBe(false);
    expect(validateReturnRequest({ reason: "other", note: " Pump " })).toMatchObject({ ok: true, note: "Pump" });
    expect(validateReturnRequest({ reason: "weather", note: "x".repeat(501) }).ok).toBe(false);
  });
  it("takes a real day or none", () => {
    expect(validateReturnRequest({ reason: "weather", wantedOn: "2026-12-05" })).toMatchObject({ wantedOn: "2026-12-05" });
    expect(validateReturnRequest({ reason: "weather", wantedOn: "2026-02-30" }).ok).toBe(false);
    expect(validateReturnRequest({ reason: "weather", wantedOn: "" })).toMatchObject({ ok: true, wantedOn: null });
  });
  it("skips the weekend for the next working day", () => {
    expect(nextWorkingDay("2026-12-04")).toBe("2026-12-07"); // Fri → Mon
    expect(nextWorkingDay("2026-12-01")).toBe("2026-12-02");
  });
  it("labels days and summaries", () => {
    expect(wantedOnLabel("2026-12-05")).toBe("Sat 5 Dec");
    expect(wantedOnLabel(null)).toBe("Not sure");
    expect(returnRequestSummary({ reason: "not_finished", wanted_on: "2026-12-07", note: "Hook-up" })).toBe("Not finished · Mon 7 Dec — Hook-up");
  });
  it("links the schedule dialog to the person and day", () => {
    expect(returnScheduleHref({ jobId: "j", requestedBy: "u", wantedOn: "2026-12-07" })).toBe("/dashboard/jobs/j?schedule=1&tech=u&day=2026-12-07");
    expect(returnScheduleHref({ jobId: "j", requestedBy: null, wantedOn: null })).toBe("/dashboard/jobs/j?schedule=1");
  });
});

describe("lib/return-visit.ts and mobile/lib/returnVisit.ts", () => {
  it("are identical from the first export", () => {
    const body = (p: string) => {
      const text = readFileSync(join(process.cwd(), p), "utf8");
      return text.slice(text.indexOf("export const RETURN_REASONS"));
    };
    expect(body("mobile/lib/returnVisit.ts")).toBe(body("lib/return-visit.ts"));
  });
});

// ---------------------------------------------------------------- the route
const requireRole = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireRole: (...a: unknown[]) => requireRole(...a) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));
const sendPushToUser = vi.fn();
vi.mock("@/lib/push", () => ({ sendPushToUser: (...a: unknown[]) => sendPushToUser(...a) }));

const JOB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQ = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ME = "66666666-6666-4666-8666-666666666666";
const OFFICE = "77777777-7777-4777-8777-777777777777";
const ADMIN = "88888888-8888-4888-8888-888888888888";

let insertResult: { error: unknown };
const inserts: unknown[] = [];
vi.mock("@/lib/api/caller-client", () => ({
  callerClient: async () => ({
    from: (table: string) => ({
      insert: async (row: unknown) => {
        inserts.push([table, row]);
        return insertResult;
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => (table === "profiles" ? Promise.resolve({ data: [
        { id: ME, full_name: "Dave Tech", role: "technician", is_active: true },
        { id: OFFICE, full_name: "Emma", role: "office", is_active: true },
        { id: ADMIN, full_name: "Old", role: "admin", is_active: false },
      ], error: null }) : q);
      q.eq = () => q;
      q.maybeSingle = async () => ({ data: { job_number: 2594, title: "Templestowe" }, error: null });
      return q;
    },
  }),
}));

import { POST } from "@/app/api/jobs/[id]/return-request/route";

const params = { params: Promise.resolve({ id: JOB }) };
const req = (body: unknown) =>
  new NextRequest(`http://localhost/api/jobs/${JOB}/return-request`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer t" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  requireRole.mockReset();
  requireRole.mockResolvedValue({ ok: true, userId: ME, role: "technician" });
  sendPushToUser.mockReset();
  sendPushToUser.mockResolvedValue({ invalidTokens: [] });
  insertResult = { error: null };
  inserts.length = 0;
});

describe("POST /api/jobs/[id]/return-request", () => {
  const good = { id: REQ, reason: "not_finished", wantedOn: "2026-12-07", note: "Hook-up left" };

  it("guards with every staff role", async () => {
    await POST(req(good), params);
    expect(requireRole).toHaveBeenCalledWith(expect.anything(), ["admin", "office", "technician"]);
  });

  it("refuses when the guard does", async () => {
    requireRole.mockResolvedValue({ ok: false, response: NextResponse.json({ error: "no" }, { status: 401 }) });
    const res = await POST(req(good), params);
    expect(res.status).toBe(401);
    expect(inserts).toHaveLength(0);
  });

  it("inserts as the caller and pushes active office/admin only", async () => {
    const res = await POST(req(good), params);
    expect(res.status).toBe(200);
    expect(inserts).toEqual([["job_return_requests", { id: REQ, job_id: JOB, reason: "not_finished", wanted_on: "2026-12-07", note: "Hook-up left" }]]);
    expect(sendPushToUser).toHaveBeenCalledTimes(1);
    const [, to, push] = sendPushToUser.mock.calls[0];
    expect(to).toBe(OFFICE);
    expect(push.title).toBe("Return visit needed — #2594 Templestowe");
    expect(push.body).toBe("Dave Tech: Not finished · Mon 7 Dec — Hook-up left");
    expect(push.data).toEqual({ type: "return_visit", jobId: JOB });
  });

  it("answers a replay as saved and pushes nothing", async () => {
    insertResult = { error: { code: "23505", message: "dup" } };
    const res = await POST(req(good), params);
    expect(res.status).toBe(200);
    expect(sendPushToUser).not.toHaveBeenCalled();
  });

  it("maps RLS and a missing table to fixed sentences", async () => {
    insertResult = { error: { code: "42501", message: "row-level security secret" } };
    let res = await POST(req(good), params);
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
    insertResult = { error: { code: "PGRST205", message: "x" } };
    res = await POST(req(good), params);
    expect(res.status).toBe(409);
  });

  it("refuses a bad body before writing", async () => {
    expect((await POST(req({ ...good, id: "nope" }), params)).status).toBe(400);
    expect((await POST(req({ ...good, reason: "other", note: "" }), params)).status).toBe(400);
    expect(inserts).toHaveLength(0);
  });

  it("a failed push never fails the request", async () => {
    sendPushToUser.mockRejectedValue(new Error("expo down"));
    const res = await POST(req(good), params);
    expect(res.status).toBe(200);
  });
});
