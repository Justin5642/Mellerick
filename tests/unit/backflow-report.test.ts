import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  REPORT_FIELDS,
  applyReportRead,
  buildReportRows,
  cleanReportValue,
  emptyReportForm,
  matchDevice,
  matchSite,
  remindersDue,
  reportProblems,
  type ReportForm,
} from "@/lib/backflow-report";
import { REPORT_READ_SCHEMA, cleanReportRead, readReportPhoto } from "@/lib/backflow-report-read";
import { backflowReminderEmail, lastPassDate, reminderContact, reminderLine } from "@/lib/backflow-reminders";

// Backflow tests logged from the photo of the signed report (0136).

function filled(over: Partial<ReportForm> = {}): ReportForm {
  return {
    ...emptyReportForm(),
    water_authority: "yarra_valley_water",
    address_line1: "94 Willandra Drive",
    suburb: "Epping",
    postcode: "3076",
    water_meter_number: "WM-123",
    device_type: "rpzd",
    protection_type: "containment",
    make: "Watts",
    model: "009",
    serial_number: "SN-1",
    size_mm: "25",
    location_description: "Front boundary",
    test_date: "2026-12-03",
    result: "pass",
    tester_name: "Dave Tester",
    tester_licence_number: "L12345",
    ...over,
  };
}

describe("report form rules", () => {
  it("Customer, site, property no. and fire service meter are not required", () => {
    const f = filled();
    expect(f.water_authority_property_number).toBe("");
    expect(f.fire_service_meter_number).toBe("");
    expect(reportProblems(f)).toEqual([]);
  });

  it("names the required boxes still empty, in form order", () => {
    expect(reportProblems(filled({ address_line1: "", water_meter_number: "", tester_licence_number: "" }))).toEqual([
      "Street address",
      "Water meter no.",
      "Tester licence no.",
    ]);
    expect(reportProblems(filled({ postcode: "30" }))).toEqual(["Postcode"]);
  });

  it("a failed test needs its reason", () => {
    expect(reportProblems(filled({ result: "fail" }))).toEqual(["Reason for failure"]);
    expect(reportProblems(filled({ result: "fail", reason_for_failure: "Spring wear/damage" }))).toEqual([]);
  });

  it("cleans values to what the database accepts", () => {
    expect(cleanReportValue("device_type", "rpzd")).toBe("rpzd");
    expect(cleanReportValue("device_type", "teapot")).toBe("");
    expect(cleanReportValue("test_date", "2026-02-30")).toBe("");
    expect(cleanReportValue("size_mm", 25)).toBe("25");
    expect(cleanReportValue("size_mm", -3)).toBe("");
    expect(cleanReportValue("relief_valve_opened", true)).toBe("yes");
    expect(cleanReportValue("contact_email", "Pat@Example.com")).toBe("pat@example.com");
    expect(cleanReportValue("contact_email", "not an email")).toBe("");
  });
});

describe("filling the form from the photo", () => {
  it("fills only empty boxes and keeps what was typed", () => {
    const form = { ...emptyReportForm(), serial_number: "TYPED" };
    const { form: next, filled: got, unsure } = applyReportRead(form, {
      is_report: true,
      values: { serial_number: "READ", make: "Watts", test_type: "repairs" },
      unsure: ["serial_number", "make"],
    });
    expect(next.serial_number).toBe("TYPED");
    expect(next.make).toBe("Watts");
    expect(next.test_type).toBe("repairs"); // replaces the "annual" default
    expect(got).toEqual(["make", "test_type"]);
    expect(unsure).toEqual(["make"]); // only flags boxes it actually filled
  });

  it("the reader's answer is cleaned and its unsure list trimmed to filled fields", () => {
    const raw: Record<string, unknown> = { is_report: true, unsure: ["make", "model", "bogus"] };
    for (const k of REPORT_FIELDS) raw[k] = null;
    raw.make = " Watts ";
    raw.device_type = "nonsense";
    const read = cleanReportRead(raw);
    expect(read.values).toEqual({ make: "Watts" });
    expect(read.unsure).toEqual(["make"]);
  });
});

describe("rows to save", () => {
  it("builds the device and test rows, optional boxes as null", () => {
    const { rows, problems } = buildReportRows({ ...filled(), check_valve_1_kpa: "34", relief_valve_opened: "yes", contact_name: "Pat" });
    expect(problems).toEqual([]);
    expect(rows!.device).toMatchObject({ address_line1: "94 Willandra Drive", water_authority_property_number: null, size_mm: 25 });
    expect(rows!.test).toMatchObject({ result: "pass", contact_name: "Pat", contact_phone: null, reason_for_failure: null });
    expect(rows!.test.test_results[0]).toMatchObject({ check_valve_1_kpa: 34, relief_valve_opened: true, group_label: "Main Device" });
  });

  it("refuses with the missing labels, never trusting the client's values", () => {
    const { rows, problems } = buildReportRows({ ...filled(), device_type: "not-a-type", test_date: "yesterday" });
    expect(rows).toBeNull();
    expect(problems).toEqual(["Device type", "Test date"]);
  });
});

describe("the 94 Willandra Drive report (office sample, 4 Dec 2026)", () => {
  // What the reader should return for that photo: no postcode written (the
  // reader supplies Epping's and flags it), "As above" owner contact = none.
  const read = cleanReportRead({
    is_report: true,
    ...Object.fromEntries(REPORT_FIELDS.map((k) => [k, null])),
    water_authority: "yarra_valley_water",
    address_line1: "94 Willandra Drive",
    suburb: "Epping",
    postcode: "3076",
    water_meter_number: "YBF025545",
    device_type: "rpzd",
    protection_type: "containment",
    make: "WATTS",
    model: "009M2-AUS",
    serial_number: "13223",
    size_mm: 25,
    location_description: "West side of boundary",
    test_type: "annual",
    test_date: "2026-09-18",
    result: "pass",
    check_valve_1_kpa: 60,
    relief_valve_kpa: 7,
    check_valve_2_kpa: 60,
    upstream_isolation_valve_tight: true,
    downstream_isolation_valve_tight: true,
    strainer_cleaned: true,
    isolating_valves_padlocked: true,
    complies_with_as_nzs_3500_1: true,
    test_kit_serial_number: "E8389-1-10",
    test_kit_calibration_date: "2026-09-17",
    tester_name: "Justin Mellerick",
    tester_licence_number: "46121",
    tester_phone: "0417 139 560",
    unsure: ["postcode"],
  });

  it("fills a complete, saveable form with the postcode flagged to check", () => {
    const { form, unsure } = applyReportRead(emptyReportForm(), read);
    expect(unsure).toEqual(["postcode"]);
    expect(reportProblems(form)).toEqual([]);
    const { rows } = buildReportRows(form);
    expect(rows!.device).toMatchObject({ address_line1: "94 Willandra Drive", suburb: "Epping", water_meter_number: "YBF025545", water_authority_property_number: null });
    expect(rows!.test).toMatchObject({
      test_date: "2026-09-18",
      test_kit_serial_number: "E8389-1-10",
      test_kit_calibration_date: "2026-09-17",
      tester_phone: "0417 139 560",
      strainer_cleaned: true,
      isolating_valves_padlocked: true,
      complies_with_as_nzs_3500_1: true,
      contact_name: null,
    });
    expect(rows!.test.test_results[0]).toMatchObject({ check_valve_1_kpa: 60, check_valve_2_kpa: 60, relief_valve_kpa: 7, upstream_isolation_valve_tight: true });
  });

  it("without a postcode it says so rather than saving", () => {
    const { form } = applyReportRead(emptyReportForm(), { ...read, values: { ...read.values, postcode: undefined } });
    expect(reportProblems(form)).toEqual(["Postcode"]);
  });
});

describe("matching an existing device", () => {
  const device = buildReportRows(filled()).rows!.device;
  it("by serial number (and make)", () => {
    expect(matchDevice([{ id: "a", serial_number: "sn 1", make: "WATTS", address_line1: null, postcode: null, water_meter_number: null }], device)).toBe("a");
    expect(matchDevice([{ id: "a", serial_number: "SN-1", make: "Zurn", address_line1: null, postcode: null, water_meter_number: null }], device)).toBeNull();
  });
  it("two devices with the serial → none (a new device rather than the wrong one)", () => {
    const d = { make: null, address_line1: null, postcode: null, water_meter_number: null, serial_number: "SN-1" };
    expect(matchDevice([{ id: "a", ...d }, { id: "b", ...d }], device)).toBeNull();
  });
  it("by meter at the same address when the one on file has no serial", () => {
    const x = { id: "m", serial_number: null, make: null, address_line1: null, postcode: null, water_meter_number: "wm123", site_address_line1: "94 Willandra Dr", site_postcode: "3076" };
    expect(matchDevice([x], device)).toBeNull(); // street spelled differently — no guess
    expect(matchDevice([{ ...x, site_address_line1: "94 Willandra Drive" }], device)).toBe("m");
  });
  it("a replaced device (same meter, different serial) is not this one", () => {
    expect(
      matchDevice([{ id: "old", serial_number: "OLD-9", make: null, address_line1: "94 Willandra Drive", postcode: "3076", water_meter_number: "WM-123" }], device)
    ).toBeNull();
  });
  it("matches exactly one site at the address", () => {
    const s = { id: "s1", customer_id: "c1", address_line1: "94 Willandra Drive", postcode: "3076" };
    expect(matchSite([s], "94 willandra drive", "3076")).toEqual(s);
    expect(matchSite([s, { ...s, id: "s2" }], "94 Willandra Drive", "3076")).toBeNull();
    expect(matchSite([s], "94 Willandra Drive", "3000")).toBeNull();
  });
});

describe("30-day office reminder", () => {
  it("due within 30 days or overdue, once per due date", () => {
    const due = remindersDue(
      [
        { id: "soon", test_frequency_months: 12, due_reminder_sent_for: null, last_pass_date: "2025-12-20" },
        { id: "later", test_frequency_months: 12, due_reminder_sent_for: null, last_pass_date: "2026-03-01" },
        { id: "overdue", test_frequency_months: 12, due_reminder_sent_for: null, last_pass_date: "2025-06-01" },
        { id: "sent", test_frequency_months: 12, due_reminder_sent_for: "2026-12-20", last_pass_date: "2025-12-20" },
        { id: "never", test_frequency_months: 12, due_reminder_sent_for: null, last_pass_date: null },
      ],
      "2026-12-03"
    );
    expect(due).toEqual([
      { id: "overdue", dueDate: "2026-06-01" },
      { id: "soon", dueDate: "2026-12-20" },
    ]);
  });

  it("uses the contact recorded at the latest test, else the customer's", () => {
    const customers = { name: "Acme", phone: "03 9000 0000", mobile: null, email: "a@x.com" };
    expect(
      reminderContact({
        customers,
        backflow_tests: [
          { test_date: "2025-01-01", result: "pass", contact_name: "Old", contact_phone: null, contact_email: null },
          { test_date: "2025-12-01", result: "pass", contact_name: "Pat", contact_phone: "0400", contact_email: null },
        ],
      })
    ).toBe("Pat · 0400");
    expect(reminderContact({ customers, backflow_tests: [] })).toBe("Acme · 03 9000 0000 · a@x.com");
    expect(reminderContact({ customers: null, backflow_tests: [] })).toBe("No contact on file");
    expect(lastPassDate([{ test_date: "2025-01-01", result: "pass" } as never, { test_date: "2025-06-01", result: "fail" } as never])).toBe("2025-01-01");
  });

  it("the email lists address, contact and last test, escaped", () => {
    const line = reminderLine(
      {
        id: "d1",
        device_type: "rpzd",
        serial_number: "SN-1",
        location_description: "Front <boundary>",
        address_line1: "94 Willandra Drive",
        suburb: "Epping",
        postcode: "3076",
        customers: null,
        sites: null,
        backflow_tests: [{ test_date: "2025-12-20", result: "pass", contact_name: "Pat", contact_phone: "0400", contact_email: null }],
      },
      "2026-12-20"
    );
    const email = backflowReminderEmail([line], "2026-12-03", "https://office.example")!;
    expect(email.subject).toBe("Backflow tests to book: 1 due within 30 days");
    expect(email.html).toContain("94 Willandra Drive, Epping, 3076");
    expect(email.html).toContain("Pat · 0400");
    expect(email.html).toContain("Front &lt;boundary&gt;");
    expect(email.html).toContain("https://office.example/dashboard/backflow/d1");
    expect(backflowReminderEmail([], "2026-12-03", "x")).toBeNull();
  });
});

// ---------------------------------------------------------------- the save route

type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
let uploads: string[] = [];
let removed: string[] = [];
let failTestInsert = false;
const caller = { userId: "tech-1", role: "technician" as const };

vi.mock("@/lib/api/guards", () => ({
  requireRole: async () => ({ ok: true, userId: caller.userId, role: caller.role }),
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));

function table(name: string) {
  const st: { action: string; payload?: Row; filters: ((r: Row) => boolean)[] } = { action: "select", filters: [] };
  const rows = () => (db[name] ??= []).filter((r) => st.filters.every((f) => f(r)));
  const run = () => {
    if (st.action === "insert") {
      if (name === "backflow_tests" && failTestInsert) return { data: null, error: { code: "42501", message: "rls" } };
      db[name].push({ ...st.payload });
      return { data: null, error: null };
    }
    if (st.action === "update") {
      rows().forEach((r) => Object.assign(r, st.payload));
      return { data: null, error: null };
    }
    return { data: rows(), error: null };
  };
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.limit = () => chain;
  chain.eq = (c: string, v: unknown) => (st.filters.push((r) => r[c] === v), chain);
  chain.ilike = (c: string, v: string) => (st.filters.push((r) => String(r[c] ?? "").toLowerCase() === v.replace(/\\/g, "").toLowerCase()), chain);
  chain.insert = (p: Row) => ((st.action = "insert"), (st.payload = p), Promise.resolve(run()));
  chain.update = (p: Row) => ((st.action = "update"), (st.payload = p), chain);
  chain.maybeSingle = async () => {
    const a = run();
    return { ...a, data: Array.isArray(a.data) ? a.data[0] ?? null : a.data };
  };
  chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
  return chain;
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => ({ from: table }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        upload: async (path: string) => (uploads.push(path), { error: null }),
        remove: async (paths: string[]) => (removed.push(...paths), { error: null }),
      }),
    },
  }),
}));

import { POST } from "@/app/api/backflow/reports/route";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const TEST_ID = "11111111-1111-4111-8111-111111111111";
function saveReq(data: Row, bytes: Uint8Array<ArrayBuffer> | null = JPEG) {
  const fd = new FormData();
  if (bytes) fd.append("file", new File([bytes], "report.jpg", { type: "image/jpeg" }));
  fd.append("data", JSON.stringify(data));
  return new NextRequest("http://localhost/api/backflow/reports", { method: "POST", body: fd });
}

describe("POST /api/backflow/reports", () => {
  beforeEach(() => {
    db = { backflow_devices: [], backflow_tests: [], jobs: [], sites: [] };
    uploads = [];
    removed = [];
    failTestInsert = false;
  });

  it("refuses without the report photo", async () => {
    const res = await POST(saveReq({ ...filled() }, null));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Add the photo of the signed test report first.");
  });

  it("refuses a missing required box, naming it", async () => {
    const res = await POST(saveReq({ ...filled(), water_meter_number: "" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Fill in: Water meter no.");
  });

  it("saves a new device with no customer, matched to the site at that address, and the photo", async () => {
    db.sites.push({ id: "s1", customer_id: "c1", address_line1: "94 Willandra Drive", postcode: "3076", is_active: true });
    const res = await POST(saveReq({ ...filled(), testId: TEST_ID, contact_name: "Pat" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.newDevice).toBe(true);
    const dev = db.backflow_devices[0];
    expect(dev).toMatchObject({ address_line1: "94 Willandra Drive", site_id: "s1", customer_id: "c1", created_by: "tech-1" });
    expect(uploads).toEqual([`${dev.id}/reports/${TEST_ID}.jpg`]);
    expect(db.backflow_tests[0]).toMatchObject({ id: TEST_ID, device_id: dev.id, report_photo_path: uploads[0], contact_name: "Pat", tested_by: "tech-1" });
  });

  it("files the test against the existing device with that serial and fills what it lacks", async () => {
    db.backflow_devices.push({ id: "old", serial_number: "SN-1", make: "Watts", is_active: true, customer_id: "c9", address_line1: null, water_meter_number: null, sites: null });
    const res = await POST(saveReq({ ...filled(), testId: TEST_ID }));
    expect((await res.json()).deviceId).toBe("old");
    expect(db.backflow_devices).toHaveLength(1);
    expect(db.backflow_devices[0]).toMatchObject({ address_line1: "94 Willandra Drive", water_meter_number: "WM-123", customer_id: "c9" });
  });

  it("a retry of a saved test answers the same test and uploads nothing", async () => {
    db.backflow_tests.push({ id: TEST_ID, device_id: "d1" });
    const res = await POST(saveReq({ ...filled(), testId: TEST_ID }));
    expect(await res.json()).toMatchObject({ ok: true, testId: TEST_ID, deviceId: "d1", existing: true });
    expect(uploads).toEqual([]);
  });

  it("removes the photo again when the test can't be saved", async () => {
    failTestInsert = true;
    const res = await POST(saveReq({ ...filled(), testId: TEST_ID }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("The test couldn't be saved.");
    expect(removed).toEqual(uploads);
  });

  it("refuses a file that isn't a picture", async () => {
    const res = await POST(saveReq({ ...filled() }, new Uint8Array([0x25, 0x50, 0x44, 0x46])));
    expect(res.status).toBe(415);
  });
});

describe("the reader's schema stays inside the structured-output limits (14 Dec 2026)", () => {
  // 39 nullable (anyOf) boxes broke every read: the API allows 16 union-typed
  // parameters and 24 optional ones per request, and answers anything over with a 400.
  it("has no union-typed parameter and nothing optional", () => {
    const props = REPORT_READ_SCHEMA.properties as Record<string, Record<string, unknown>>;
    const unions = Object.values(props).filter((p) => "anyOf" in p || Array.isArray(p.type));
    expect(unions).toEqual([]);
    expect([...REPORT_READ_SCHEMA.required].sort()).toEqual(Object.keys(props).sort());
  });

  it("reads the all-text answer: empty stays empty, yes/no and numbers as text", () => {
    const raw: Record<string, unknown> = { is_report: true, unsure: [] };
    for (const k of REPORT_FIELDS) raw[k] = "";
    raw.size_mm = "25";
    raw.mains_pressure_kpa = "350 kPa";
    raw.check_valve_1_leaked = "no";
    raw.strainer_cleaned = "yes";
    const read = cleanReportRead(raw);
    expect(read.values).toEqual({ size_mm: "25", mains_pressure_kpa: "350", check_valve_1_leaked: "no", strainer_cleaned: "yes" });
  });
});

describe("the reader call leaves room for thinking (14 Dec 2026)", () => {
  it("asks for at least 16000 tokens and fills from the answer", async () => {
    const parsed: Record<string, unknown> = { is_report: true, unsure: [] };
    for (const k of REPORT_FIELDS) parsed[k] = "";
    parsed.make = "WATTS";
    const parse = vi.fn().mockResolvedValue({ stop_reason: "end_turn", parsed_output: parsed });
    const client = { beta: { messages: { parse } } } as unknown as Parameters<typeof readReportPhoto>[2];
    const read = await readReportPhoto(Buffer.from([0xff, 0xd8, 0xff, 0x00]), "image/jpeg", client);
    expect(parse.mock.calls[0][0].max_tokens).toBeGreaterThanOrEqual(16000);
    expect(read.values).toEqual({ make: "WATTS" });
  });
});
