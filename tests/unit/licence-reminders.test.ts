import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// The daily licences cron (0129): reminders to the holder, the Monday admin
// summary, and the 12-month leaver purge.

let cronOk = true;
vi.mock("@/lib/api/guards", () => ({
  requireCronSecret: () => (cronOk ? { ok: true } : { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) }),
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));
vi.mock("@/lib/env", () => ({ appUrl: () => "https://app.test" }));
const sendPush = vi.fn();
vi.mock("@/lib/push", () => ({ sendPushToUser: (...a: unknown[]) => sendPush(...a) }));
const sendEmail = vi.fn();
vi.mock("@/lib/resend", () => ({
  getResend: () => ({ emails: { send: (m: unknown) => sendEmail(m) } }),
  getFromAddress: () => "from@test",
  getReplyTo: () => ["reply@test"],
}));

let licences: Record<string, unknown>[] = [];
let profiles: Record<string, unknown>[] = [];
let departures: Record<string, unknown>[] = [];
let missing = false;
let updates: { id: unknown; patch: unknown }[] = [];
let removedFiles: string[] = [];
let deletedFor: unknown[] = [];

function admin() {
  return {
    from(table: string) {
      const st: { action: string; patch?: unknown; eq: [string, unknown][] } = { action: "select", eq: [] };
      const data = () => (table === "staff_licences" ? licences : table === "profiles" ? profiles : departures);
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.order = () => chain;
      chain.eq = (c: string, v: unknown) => {
        st.eq.push([c, v]);
        if (st.action === "update") {
          updates.push({ id: v, patch: st.patch });
          return Promise.resolve({ error: null });
        }
        return chain;
      };
      chain.update = (p: unknown) => ((st.action = "update"), (st.patch = p), chain);
      chain.delete = () => ((st.action = "delete"), chain);
      chain.range = async () =>
        missing && table === "staff_licences" ? { data: null, error: { code: "42P01", message: "missing" } } : { data: data(), error: null };
      chain.then = (res: (v: unknown) => unknown) => {
        if (st.action === "delete") {
          const id = st.eq.find(([c]) => c === "staff_id")?.[1];
          deletedFor.push(id);
          const gone = licences.filter((l) => l.staff_id === id);
          licences = licences.filter((l) => l.staff_id !== id);
          return Promise.resolve({ data: gone.map((g) => ({ id: g.id })), error: null }).then(res);
        }
        return Promise.resolve({ data: data(), error: null }).then(res);
      };
      return chain;
    },
    storage: {
      from: () => ({
        list: async (prefix: string) => ({ data: prefix.includes("/") ? [{ name: "old.jpg" }] : [{ name: "L9" }], error: null }),
        remove: async (paths: string[]) => (removedFiles.push(...paths), { error: null }),
      }),
    },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin() }));

import { GET } from "@/app/api/licences/reminders/route";

const req = () => new NextRequest("http://localhost/api/licences/reminders");

beforeEach(() => {
  cronOk = true;
  missing = false;
  updates = [];
  removedFiles = [];
  deletedFor = [];
  sendPush.mockReset().mockResolvedValue({ sent: 1, failed: 0, invalidTokens: [], errors: [] });
  sendEmail.mockReset().mockResolvedValue({ error: null });
  process.env.RESEND_API_KEY = "k";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T21:10:00Z")); // Wed 2 Dec, 8:10 am Melbourne
  profiles = [
    { id: "t1", full_name: "Tim Tech", email: "tim@test", role: "technician", is_active: true },
    { id: "a1", full_name: "Ann Admin", email: "ann@test", role: "admin", is_active: true },
    { id: "gone", full_name: "Left", email: "left@test", role: "technician", is_active: false },
  ];
  licences = [
    { id: "L1", staff_id: "t1", licence_type: "white_card", custom_name: null, expiry_date: "2027-01-01", photo_path: null, verified_at: null, reminder_days_sent: null, reminder_expiry: null },
    { id: "L2", staff_id: "t1", licence_type: "cpr", custom_name: null, expiry_date: "2027-01-01", photo_path: null, verified_at: "x", reminder_days_sent: 30, reminder_expiry: "2027-01-01" },
    { id: "L3", staff_id: "gone", licence_type: "cpr", custom_name: null, expiry_date: "2026-12-05", photo_path: "gone/L3/1.jpg", verified_at: null, reminder_days_sent: null, reminder_expiry: null },
  ];
  departures = [{ staff_id: "gone", left_at: "2025-11-01T00:00:00Z" }];
});
afterEach(() => vi.useRealTimers());

describe("licences cron", () => {
  it("needs the cron secret", async () => {
    cronOk = false;
    expect((await GET(req())).status).toBe(401);
  });

  it("skips before 0129", async () => {
    missing = true;
    expect(await (await GET(req())).json()).toEqual({ skipped: true });
  });

  it("reminds the active holder once (push + email), records it, never a leaver", async () => {
    const body = await (await GET(req())).json();
    expect(body.reminded).toBe(1);
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1]).toBe("t1");
    expect(sendPush.mock.calls[0][2]).toMatchObject({ title: "Your White Card expires in 30 days", data: { type: "licence_expiry", licenceId: "L1" } });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: ["tim@test"], subject: "Your White Card expires in 30 days" });
    // The admins hear the same day (Justin, 2 Dec 2026).
    expect(sendEmail.mock.calls[1][0].subject).toMatch(/^Licence expiring: .* — White Card$/);
    expect(sendEmail.mock.calls[1][0].to).not.toContain("tim@test");
    expect(body.adminsAlerted).toBe(true);
    expect(updates).toEqual([{ id: "L1", patch: { reminder_days_sent: 30, reminder_expiry: "2027-01-01" } }]);
    expect(body.summaryEmailed).toBe(false); // not a Monday
  });

  it("a failed push still emails; a failed email still records after a push", async () => {
    sendPush.mockRejectedValue(new Error("expo down"));
    const body = await (await GET(req())).json();
    expect(body.reminded).toBe(1);
    sendPush.mockResolvedValue({ sent: 0, failed: 0, invalidTokens: [], errors: [] });
    sendEmail.mockResolvedValue({ error: { message: "bad" } });
    updates = [];
    licences[0].reminder_days_sent = null;
    const again = await (await GET(req())).json();
    expect(again.reminded).toBe(0); // reached nobody → tried again tomorrow
    expect(updates).toEqual([]);
  });

  it("records the reminder when only the admins could be told", async () => {
    sendPush.mockResolvedValue({ sent: 0, failed: 0, invalidTokens: [], errors: [] });
    sendEmail.mockImplementation(async (m: { to: string[] }) => (m.to.includes("tim@test") ? { error: { message: "bad" } } : { error: null }));
    const body = await (await GET(req())).json();
    expect(body.adminsAlerted).toBe(true);
    expect(body.reminded).toBe(1);
    expect(updates).toEqual([{ id: "L1", patch: { reminder_days_sent: 30, reminder_expiry: "2027-01-01" } }]);
  });

  it("purges a leaver 12 months on: files by folder, then rows", async () => {
    const body = await (await GET(req())).json();
    expect(body.purged).toBe(1);
    expect(deletedFor).toEqual(["gone"]);
    expect(removedFiles.sort()).toEqual(["gone/L3/1.jpg", "gone/L9/old.jpg"].sort());
  });

  it("keeps a leaver who left less than 12 months ago", async () => {
    departures = [{ staff_id: "gone", left_at: "2026-06-01T00:00:00Z" }];
    const body = await (await GET(req())).json();
    expect(body.purged).toBe(0);
    expect(deletedFor).toEqual([]);
  });

  it("on Monday emails the admins a summary", async () => {
    vi.setSystemTime(new Date("2026-11-29T21:10:00Z")); // Mon 30 Nov Melbourne
    const body = await (await GET(req())).json();
    expect(body.summaryEmailed).toBe(true);
    const summary = sendEmail.mock.calls.map((c) => c[0] as { to: string[]; subject: string }).find((m) => m.subject.startsWith("Staff licences"));
    expect(summary?.to).toEqual(["ann@test"]);
    expect(summary?.subject).toBe("Staff licences: 2 expired or expiring, 1 not checked");
  });
});
