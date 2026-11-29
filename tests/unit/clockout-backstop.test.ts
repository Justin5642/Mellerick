import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  BACKSTOP_ENTRY_COLUMNS,
  backstopApplies,
  backstopPush,
  buildBackstopEmail,
  groupByStaff,
  signOutsDigest,
  unfixedSignOuts,
  type BackstopEntry,
  type BackstopStaff,
  type UnfixedSignOut,
} from "@/lib/clockout-backstop";
import { buildDigest } from "@/lib/weekly-digest";
import type { ScheduleLeave } from "@/lib/staff-leave";

// Melbourne is AEDT (UTC+11) in late November.
const TODAY = "2026-11-25"; // Wednesday
const staff: BackstopStaff[] = [
  { id: "dave", full_name: "Dave", role: "technician", is_active: true, auto_clock: null },
  { id: "brodie", full_name: "Brodie", role: "technician", is_active: true, auto_clock: null },
  { id: "off", full_name: "Switched Off", role: "technician", is_active: true, auto_clock: false },
  { id: "gone", full_name: "Gone", role: "technician", is_active: false, auto_clock: null },
  { id: "emma", full_name: "Emma", role: "office", is_active: true, auto_clock: null },
  { id: "drv", full_name: "Office Driver", role: "office", is_active: true, auto_clock: true },
];
const jobs = [
  { id: "j1", job_number: 2594, title: "Templestowe" },
  { id: "j2", job_number: 2600, title: "Epping" },
];
const entry = (over: Partial<BackstopEntry>): BackstopEntry => ({
  id: "e",
  job_id: "j1",
  staff_id: "dave",
  clock_in: "2026-11-23T20:42:00Z", // Tue 24 Nov 07:42 Melbourne
  clock_out: null,
  entry_type: "work",
  ...over,
});

describe("unfixedSignOuts", () => {
  it("lists a work clock still running from yesterday, with Melbourne day and job", () => {
    const out = unfixedSignOuts({ entries: [entry({ id: "e1" })], staff, jobs, todayKey: TODAY });
    expect(out).toEqual([
      expect.objectContaining({ timeEntryId: "e1", staffName: "Dave", jobNumber: "2594", jobTitle: "Templestowe", dayKey: "2026-11-24" }),
    ]);
  });

  it("uses the Melbourne day, not the UTC one", () => {
    // 2026-11-24T14:00Z = Wed 25 Nov 01:00 Melbourne = today → not listed
    expect(unfixedSignOuts({ entries: [entry({ clock_in: "2026-11-24T14:00:00Z" })], staff, jobs, todayKey: TODAY })).toEqual([]);
    // 2026-11-24T12:00Z = Tue 24 Nov 23:00 Melbourne → listed
    expect(unfixedSignOuts({ entries: [entry({ clock_in: "2026-11-24T12:00:00Z" })], staff, jobs, todayKey: TODAY })[0].dayKey).toBe("2026-11-24");
  });

  it("leaves out closed entries, travel, today's clocks and anything older than 14 days", () => {
    const out = unfixedSignOuts({
      entries: [
        entry({ id: "closed", clock_out: "2026-11-24T05:00:00Z" }),
        entry({ id: "travel", entry_type: "travel" }),
        entry({ id: "today", clock_in: "2026-11-24T21:00:00Z" }),
        entry({ id: "old", clock_in: "2026-11-01T21:00:00Z" }),
        entry({ id: "edge", clock_in: "2026-11-10T21:00:00Z" }), // 11 Nov Melbourne — exactly 14 days back
      ],
      staff,
      jobs,
      todayKey: TODAY,
    });
    expect(out.map((i) => i.timeEntryId)).toEqual(["edge"]);
  });

  it("matches the phone's prompt rule: auto_clock false, inactive, and office without auto_clock are skipped", () => {
    const out = unfixedSignOuts({
      entries: ["dave", "off", "gone", "emma", "drv", "unknown"].map((s) => entry({ id: s, staff_id: s })),
      staff,
      jobs,
      todayKey: TODAY,
    });
    expect(out.map((i) => i.staffId).sort()).toEqual(["dave", "drv"]);
    expect(backstopApplies(null, null)).toBe(true);
    expect(backstopApplies("admin", true)).toBe(true);
    expect(backstopApplies("technician", false)).toBe(false);
  });

  it("skips a day the person had full-day leave, not a part day", () => {
    const leave = (over: Partial<ScheduleLeave>): ScheduleLeave => ({
      id: null, staff_id: "dave", start_date: "2026-11-24", end_date: "2026-11-24", hours: 7.6, start_time: null, end_time: null, leave_type: "sick", ...over,
    });
    expect(unfixedSignOuts({ entries: [entry({})], staff, jobs, todayKey: TODAY, leave: [leave({})] })).toEqual([]);
    expect(unfixedSignOuts({ entries: [entry({})], staff, jobs, todayKey: TODAY, leave: [leave({ hours: 2 })] })).toHaveLength(1);
    expect(unfixedSignOuts({ entries: [entry({})], staff, jobs, todayKey: TODAY, leave: [leave({ staff_id: "brodie" })] })).toHaveLength(1);
  });

  it("sorts oldest first", () => {
    const out = unfixedSignOuts({
      entries: [entry({ id: "b" }), entry({ id: "a", clock_in: "2026-11-20T21:00:00Z" })],
      staff,
      jobs,
      todayKey: TODAY,
    });
    expect(out.map((i) => i.timeEntryId)).toEqual(["a", "b"]);
  });

  it("names its columns — never * or rate_override", () => {
    expect(BACKSTOP_ENTRY_COLUMNS).not.toMatch(/\*|rate/);
  });
});

const item = (over: Partial<UnfixedSignOut>): UnfixedSignOut => ({
  timeEntryId: "e1", staffId: "dave", staffName: "Dave", jobId: "j1", jobNumber: "2594", jobTitle: "Templestowe", dayKey: "2026-11-24", clockIn: "2026-11-23T20:42:00.000Z", ...over,
});

describe("backstopPush", () => {
  it("one job yesterday", () => {
    expect(backstopPush([item({})], TODAY)).toEqual({
      title: "You didn't sign out yesterday",
      body: "#2594 Templestowe — fix your hours",
      data: { type: "clockout_backstop", jobId: "j1", timeEntryId: "e1" },
    });
  });

  it("an older day, and several jobs", () => {
    expect(backstopPush([item({ dayKey: "2026-11-20" })], TODAY)?.title).toBe("You didn't sign out on Fri 20 Nov");
    const many = backstopPush([item({ dayKey: "2026-11-20" }), item({ timeEntryId: "e2", jobId: "j2", jobNumber: "2600" }), item({ timeEntryId: "e3", jobId: "j3" })], TODAY)!;
    expect(many.title).toBe("You haven't signed out since Fri 20 Nov");
    expect(many.body).toBe("3 jobs — fix your hours");
    expect(many.data.timeEntryId).toBe("e1");
    expect(backstopPush([], TODAY)).toBeNull();
  });

  it("carries no money", () => {
    expect(JSON.stringify(backstopPush([item({})], TODAY))).not.toMatch(/\$|rate|amount|cost/i);
  });
});

describe("emails", () => {
  it("admin email lists each tech with links to the job's Time tab; none for nothing", () => {
    const email = buildBackstopEmail([item({}), item({ timeEntryId: "e2", staffId: "brodie", staffName: "Brodie <b>", jobId: "j2" })], "https://app.test")!;
    expect(email.subject).toBe("2 sign-outs not fixed — 2 technicians still clocked on");
    expect(email.html).toContain("https://app.test/dashboard/jobs/j1?tab=time");
    expect(email.html).toContain("Brodie &lt;b&gt;");
    expect(email.text).toContain("Tue 24 Nov");
    expect(email.text).toContain("https://app.test/dashboard");
    expect(buildBackstopEmail([], "https://app.test")).toBeNull();
    expect(groupByStaff([item({}), item({ timeEntryId: "x" })])).toHaveLength(1);
  });

  it("Monday digest shows the short list, and leaves it out when absent", () => {
    const base = {
      appUrl: "https://app.test",
      unallocated: { count: 0, total: 0, bills: [] },
      coverage: [],
      overdue: { count: 0, total: 0, top: [] },
      awaitingInvoice: { count: 0, oldest: [] },
    } as unknown as Parameters<typeof buildDigest>[0];
    const items = Array.from({ length: 10 }, (_, n) => item({ timeEntryId: `e${n}` }));
    const withIt = buildDigest({ ...base, signOuts: signOutsDigest(items) });
    expect(withIt.text).toContain("NOT SIGNED OUT: 10 clocks");
    expect(withIt.text).toContain("…and 2 more");
    expect(withIt.html).toContain("Not signed out: 10 clocks");
    expect(buildDigest({ ...base, signOuts: null }).text).not.toContain("NOT SIGNED OUT");
    expect(buildDigest({ ...base, signOuts: signOutsDigest([]) }).text).not.toContain("NOT SIGNED OUT");
  });
});

// ---- The cron route ----

const requireCronSecret = vi.fn();
const loadUnfixedSignOuts = vi.fn();
const loadAdminEmails = vi.fn();
const sendPushToUser = vi.fn();
const send = vi.fn();

vi.mock("@/lib/api/guards", () => ({ requireCronSecret: (...a: unknown[]) => requireCronSecret(...a) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/clockout-backstop-data", () => ({
  loadUnfixedSignOuts: (...a: unknown[]) => loadUnfixedSignOuts(...a),
  loadAdminEmails: (...a: unknown[]) => loadAdminEmails(...a),
}));
vi.mock("@/lib/push", () => ({ sendPushToUser: (...a: unknown[]) => sendPushToUser(...a) }));
vi.mock("@/lib/resend", () => ({
  getResend: () => ({ emails: { send: (...a: unknown[]) => send(...a) } }),
  getFromAddress: () => "from@test",
  getReplyTo: () => ["reply@test"],
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));

const req = () => new NextRequest("http://localhost/api/reports/clockout-backstop");

describe("GET /api/reports/clockout-backstop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireCronSecret.mockReturnValue({ ok: true });
    loadAdminEmails.mockResolvedValue(["boss@test"]);
    sendPushToUser.mockResolvedValue({ sent: 1, failed: 0, invalidTokens: [], errors: [] });
    send.mockResolvedValue({ error: null });
  });

  it("refuses without the cron secret and reads nothing", async () => {
    const { NextResponse } = await import("next/server");
    requireCronSecret.mockReturnValue({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    expect((await GET(req())).status).toBe(401);
    expect(loadUnfixedSignOuts).not.toHaveBeenCalled();
  });

  it("sends nothing when everyone signed out", async () => {
    loadUnfixedSignOuts.mockResolvedValue([]);
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    const res = await GET(req());
    expect(await res.json()).toEqual({ items: 0, emailed: false, pushed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(sendPushToUser).not.toHaveBeenCalled();
  });

  it("emails the admins and pushes each technician once", async () => {
    loadUnfixedSignOuts.mockResolvedValue([item({}), item({ timeEntryId: "e2", jobId: "j2" }), item({ timeEntryId: "e3", staffId: "brodie", staffName: "Brodie" })]);
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    const body = await (await GET(req())).json();
    expect(body).toEqual({ items: 3, emailed: true, pushed: 2 });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: ["boss@test"], replyTo: ["reply@test"] }));
    expect(sendPushToUser).toHaveBeenCalledTimes(2);
    expect(sendPushToUser.mock.calls[0][1]).toBe("dave");
    expect(sendPushToUser.mock.calls[0][2].body).toBe("2 jobs — fix your hours");
  });

  it("a failed push doesn't stop the email", async () => {
    loadUnfixedSignOuts.mockResolvedValue([item({})]);
    sendPushToUser.mockRejectedValue(new Error("boom"));
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    expect(await (await GET(req())).json()).toEqual({ items: 1, emailed: true, pushed: 0 });
  });

  it("a failed read answers a fixed sentence", async () => {
    loadUnfixedSignOuts.mockRejectedValue(new Error("relation time_entries secret detail"));
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Clock-out check failed" });
  });

  it("no admin email address → no email, pushes still go", async () => {
    loadUnfixedSignOuts.mockResolvedValue([item({})]);
    loadAdminEmails.mockResolvedValue([]);
    const { GET } = await import("@/app/api/reports/clockout-backstop/route");
    expect(await (await GET(req())).json()).toEqual({ items: 1, emailed: false, pushed: 1 });
    expect(send).not.toHaveBeenCalled();
  });
});
