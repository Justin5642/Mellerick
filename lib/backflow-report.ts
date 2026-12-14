// Logging a backflow test from a photo of the signed report (0136, a draft until applied, 3 Dec 2026).
//
// The signed paper report is the legal record, so the photo comes first; the
// reader fills the form from it and flags what it wasn't sure of; the tester
// checks the amber boxes and saves. A device is identified by its street
// address (and serial number), not by a customer — Customer, Site, Water
// Authority Property No. and Fire Service Meter No. are optional.
//
// Pure: used by the page, the save route and the reminder cron. No money.

import { DEVICE_TYPES, PROTECTION_TYPES, TEST_TYPES, WATER_AUTHORITIES, computeNextDueDate } from "./backflow";

export const REPORT_FIELDS = [
  "water_authority",
  "address_line1",
  "suburb",
  "postcode",
  "water_meter_number",
  "water_authority_property_number",
  "fire_service_meter_number",
  "device_type",
  "protection_type",
  "make",
  "model",
  "serial_number",
  "size_mm",
  "location_description",
  "test_type",
  "test_date",
  "result",
  "mains_pressure_kpa",
  "check_valve_1_kpa",
  "check_valve_1_leaked",
  "check_valve_2_kpa",
  "check_valve_2_leaked",
  "relief_valve_kpa",
  "relief_valve_opened",
  "upstream_isolation_valve_tight",
  "downstream_isolation_valve_tight",
  "strainer_cleaned",
  "isolating_valves_padlocked",
  "complies_with_as_nzs_3500_1",
  "reason_for_failure",
  "test_kit_serial_number",
  "test_kit_calibration_date",
  "tester_name",
  "tester_licence_number",
  "tester_phone",
  "contact_name",
  "contact_phone",
  "contact_email",
  "remarks",
] as const;

export type ReportField = (typeof REPORT_FIELDS)[number];

/** Every box on the form is text; yes/no answers are "", "yes" or "no". */
export type ReportForm = Record<ReportField, string>;

export const REPORT_LABELS: Record<ReportField, string> = {
  water_authority: "Water authority",
  address_line1: "Street address",
  suburb: "Suburb",
  postcode: "Postcode",
  water_meter_number: "Water meter no.",
  water_authority_property_number: "Water authority property no.",
  fire_service_meter_number: "Fire service meter no.",
  device_type: "Device type",
  protection_type: "Protection type",
  make: "Make",
  model: "Model",
  serial_number: "Serial no.",
  size_mm: "Size (mm)",
  location_description: "Location of device",
  test_type: "Test type",
  test_date: "Test date",
  result: "Pass / fail",
  mains_pressure_kpa: "Mains pressure (kPa)",
  check_valve_1_kpa: "Check valve 1 (kPa)",
  check_valve_1_leaked: "Check valve 1 leaked",
  check_valve_2_kpa: "Check valve 2 (kPa)",
  check_valve_2_leaked: "Check valve 2 leaked",
  relief_valve_kpa: "Relief valve opened at (kPa)",
  relief_valve_opened: "Relief valve opened",
  upstream_isolation_valve_tight: "Upstream isolating valve tight",
  downstream_isolation_valve_tight: "Downstream isolating valve tight",
  strainer_cleaned: "Strainer cleaned",
  isolating_valves_padlocked: "Isolating valves padlocked",
  complies_with_as_nzs_3500_1: "Complies with AS/NZS 3500.1",
  reason_for_failure: "Reason for failure",
  test_kit_serial_number: "Test kit serial no.",
  test_kit_calibration_date: "Test kit calibrated",
  tester_name: "Tester name",
  tester_licence_number: "Tester licence no.",
  tester_phone: "Tester phone",
  contact_name: "Contact name",
  contact_phone: "Contact phone",
  contact_email: "Contact email",
  remarks: "Remarks",
};

/** What must be on every saved report (office, 3 Dec 2026). */
export const REPORT_REQUIRED: ReportField[] = [
  "water_authority",
  "address_line1",
  "suburb",
  "postcode",
  "water_meter_number",
  "device_type",
  "protection_type",
  "make",
  "model",
  "serial_number",
  "size_mm",
  "location_description",
  "test_date",
  "result",
  "tester_name",
  "tester_licence_number",
];

export const MAX_REPORT_PHOTO_BYTES = 5 * 1024 * 1024;

const MAX_LEN: Partial<Record<ReportField, number>> = {
  address_line1: 200,
  suburb: 100,
  postcode: 10,
  contact_name: 200,
  contact_phone: 50,
  contact_email: 200,
  remarks: 2000,
  reason_for_failure: 200,
  location_description: 300,
};
const DEFAULT_MAX = 120;

const YES_NO: ReportField[] = [
  "check_valve_1_leaked",
  "check_valve_2_leaked",
  "relief_valve_opened",
  "upstream_isolation_valve_tight",
  "downstream_isolation_valve_tight",
  "strainer_cleaned",
  "isolating_valves_padlocked",
  "complies_with_as_nzs_3500_1",
];
const NUMBERS: ReportField[] = ["size_mm", "mains_pressure_kpa", "check_valve_1_kpa", "check_valve_2_kpa", "relief_valve_kpa"];

export function emptyReportForm(): ReportForm {
  const f = {} as ReportForm;
  for (const k of REPORT_FIELDS) f[k] = "";
  f.test_type = "annual";
  return f;
}

function isDateKey(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 1990 && y <= 2100;
}

/** One value as the form holds it, or "" when it isn't a sane value for the field. */
export function cleanReportValue(field: ReportField, raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (YES_NO.includes(field)) {
    if (raw === true || raw === "yes") return "yes";
    if (raw === false || raw === "no") return "no";
    return "";
  }
  if (NUMBERS.includes(field)) {
    // "" (the reader's "not on the report") must stay empty — Number("") is 0.
    // "350 kPa" or "DN25" give their number.
    let n: number;
    if (typeof raw === "number") n = raw;
    else {
      const m = String(raw).match(/\d+(?:\.\d+)?/);
      if (!m) return "";
      n = Number(m[0]);
    }
    return Number.isFinite(n) && n >= 0 && n < 100000 ? String(Math.round(n * 10) / 10) : "";
  }
  const t = String(raw).trim().replace(/\s+/g, " ");
  if (!t) return "";
  switch (field) {
    case "water_authority":
      return WATER_AUTHORITIES.some((w) => w.value === t) ? t : "";
    case "device_type":
      return DEVICE_TYPES.some((d) => d.value === t) ? t : "";
    case "protection_type":
      return PROTECTION_TYPES.some((p) => p.value === t) ? t : "";
    case "test_type":
      return TEST_TYPES.some((p) => p.value === t) ? t : "";
    case "result":
      return t === "pass" || t === "fail" ? t : "";
    case "test_date":
    case "test_kit_calibration_date":
      return isDateKey(t) ? t : "";
    case "tester_phone":
      return t.slice(0, 50);
    case "postcode":
      return /^\d{4}$/.test(t) ? t : "";
    case "contact_email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t.toLowerCase().slice(0, 200) : "";
    default:
      return t.slice(0, MAX_LEN[field] ?? DEFAULT_MAX);
  }
}

export interface ReportRead {
  is_report: boolean;
  values: Partial<Record<ReportField, string>>;
  /** Fields the reader wasn't sure of — shown amber until someone checks them. */
  unsure: ReportField[];
}

/** Fill only empty boxes; what was typed always stays. */
export function applyReportRead(form: ReportForm, read: ReportRead): { form: ReportForm; filled: ReportField[]; unsure: ReportField[] } {
  const next = { ...form };
  const filled: ReportField[] = [];
  for (const k of REPORT_FIELDS) {
    const v = read.values[k];
    if (!v) continue;
    const current = form[k].trim();
    // test_type starts on "annual" — a reader's answer replaces that default.
    if (current && !(k === "test_type" && current === "annual")) continue;
    next[k] = v;
    filled.push(k);
  }
  const unsure = read.unsure.filter((k) => filled.includes(k));
  return { form: next, filled, unsure };
}

/** Labels of required boxes still empty, in form order. */
export function reportProblems(form: ReportForm): string[] {
  const missing = REPORT_REQUIRED.filter((k) => !cleanReportValue(k, form[k]));
  const problems = missing.map((k) => REPORT_LABELS[k]);
  if (form.result === "fail" && !form.reason_for_failure.trim()) problems.push(REPORT_LABELS.reason_for_failure);
  return problems;
}

/** "Fill in: Street address, Water meter no." — one full stop at the end. */
export function fillInSentence(problems: string[]): string {
  const list = problems.join(", ");
  return `Fill in: ${list}${list.endsWith(".") ? "" : "."}`;
}

function nullIfEmpty(v: string): string | null {
  return v ? v : null;
}
function yesNo(v: string): boolean | null {
  return v === "yes" ? true : v === "no" ? false : null;
}
function num(v: string): number | null {
  return v === "" ? null : Number(v);
}

export interface ReportRows {
  device: {
    water_authority: string;
    address_line1: string;
    suburb: string;
    postcode: string;
    water_meter_number: string;
    water_authority_property_number: string | null;
    fire_service_meter_number: string | null;
    device_type: string;
    protection_type: string;
    make: string;
    model: string;
    serial_number: string;
    size_mm: number;
    location_description: string;
  };
  test: {
    test_type: string;
    test_date: string;
    result: "pass" | "fail";
    mains_pressure_kpa: number | null;
    reason_for_failure: string | null;
    strainer_cleaned: boolean | null;
    isolating_valves_padlocked: boolean | null;
    complies_with_as_nzs_3500_1: boolean | null;
    test_kit_serial_number: string | null;
    test_kit_calibration_date: string | null;
    tester_name: string;
    tester_licence_number: string;
    tester_phone: string | null;
    contact_name: string | null;
    contact_phone: string | null;
    contact_email: string | null;
    remarks: string | null;
    test_results: Array<Record<string, unknown>>;
  };
}

/** Server side: every value cleaned again; null + the missing labels when it can't be saved. */
export function buildReportRows(body: unknown): { rows: ReportRows | null; problems: string[] } {
  const src = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const f = emptyReportForm();
  for (const k of REPORT_FIELDS) f[k] = cleanReportValue(k, src[k]) || (k === "test_type" ? "annual" : "");
  const problems = reportProblems(f);
  if (problems.length) return { rows: null, problems };
  return {
    problems: [],
    rows: {
      device: {
        water_authority: f.water_authority,
        address_line1: f.address_line1,
        suburb: f.suburb,
        postcode: f.postcode,
        water_meter_number: f.water_meter_number,
        water_authority_property_number: nullIfEmpty(f.water_authority_property_number),
        fire_service_meter_number: nullIfEmpty(f.fire_service_meter_number),
        device_type: f.device_type,
        protection_type: f.protection_type,
        make: f.make,
        model: f.model,
        serial_number: f.serial_number,
        size_mm: Number(f.size_mm),
        location_description: f.location_description,
      },
      test: {
        test_type: f.test_type,
        test_date: f.test_date,
        result: f.result as "pass" | "fail",
        mains_pressure_kpa: num(f.mains_pressure_kpa),
        reason_for_failure: f.result === "fail" ? f.reason_for_failure : null,
        strainer_cleaned: yesNo(f.strainer_cleaned),
        isolating_valves_padlocked: yesNo(f.isolating_valves_padlocked),
        complies_with_as_nzs_3500_1: yesNo(f.complies_with_as_nzs_3500_1),
        test_kit_serial_number: nullIfEmpty(f.test_kit_serial_number),
        test_kit_calibration_date: nullIfEmpty(f.test_kit_calibration_date),
        tester_name: f.tester_name,
        tester_licence_number: f.tester_licence_number,
        tester_phone: nullIfEmpty(f.tester_phone),
        contact_name: nullIfEmpty(f.contact_name),
        contact_phone: nullIfEmpty(f.contact_phone),
        contact_email: nullIfEmpty(f.contact_email),
        remarks: nullIfEmpty(f.remarks),
        // Same shape as the hand-entered form's device groups (0021), plus the
        // relief valve reading the report prints.
        test_results: [
          {
            group_label: "Main Device",
            make: f.make,
            model: f.model,
            serial_number: f.serial_number,
            size_mm: Number(f.size_mm),
            check_valve_1_kpa: num(f.check_valve_1_kpa),
            check_valve_1_leaked: yesNo(f.check_valve_1_leaked),
            check_valve_2_kpa: num(f.check_valve_2_kpa),
            check_valve_2_leaked: yesNo(f.check_valve_2_leaked),
            relief_valve_opened: yesNo(f.relief_valve_opened),
            relief_valve_kpa: num(f.relief_valve_kpa),
            upstream_isolation_valve_tight: yesNo(f.upstream_isolation_valve_tight),
            downstream_isolation_valve_tight: yesNo(f.downstream_isolation_valve_tight),
          },
        ],
      },
    },
  };
}

function key(v: string | null | undefined): string {
  return (v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface DeviceCandidate {
  id: string;
  serial_number: string | null;
  make: string | null;
  address_line1: string | null;
  postcode: string | null;
  water_meter_number: string | null;
  site_address_line1?: string | null;
  site_postcode?: string | null;
}

/**
 * The existing device this report is for: the same serial number (and make,
 * when both have one); failing that, the same water meter at the same
 * address, when the one on file has no serial recorded. Ambiguous (two
 * matches) → none, so a new device is made rather
 * than a test filed against the wrong one.
 */
export function matchDevice(devices: DeviceCandidate[], d: ReportRows["device"]): string | null {
  const serial = key(d.serial_number);
  if (serial) {
    const bySerial = devices.filter(
      (x) => key(x.serial_number) === serial && (!key(x.make) || key(x.make) === key(d.make))
    );
    if (bySerial.length === 1) return bySerial[0].id;
    if (bySerial.length > 1) return null;
  }
  const meter = key(d.water_meter_number);
  const street = key(d.address_line1);
  if (!meter || !street) return null;
  const byMeter = devices.filter(
    (x) =>
      // A device on file with a DIFFERENT serial is a replaced device, not this one.
      (!key(x.serial_number) || key(x.serial_number) === serial) &&
      key(x.water_meter_number) === meter &&
      (key(x.address_line1 ?? x.site_address_line1) === street) &&
      (!key(x.postcode ?? x.site_postcode) || key(x.postcode ?? x.site_postcode) === key(d.postcode))
  );
  return byMeter.length === 1 ? byMeter[0].id : null;
}

export interface SiteCandidate {
  id: string;
  customer_id: string | null;
  address_line1: string | null;
  postcode: string | null;
}

/** The one site at this street address and postcode, if exactly one. */
export function matchSite(sites: SiteCandidate[], address: string, postcode: string): SiteCandidate | null {
  const street = key(address);
  if (!street) return null;
  const hits = sites.filter((s) => key(s.address_line1) === street && (!key(s.postcode) || key(s.postcode) === key(postcode)));
  return hits.length === 1 ? hits[0] : null;
}

// ---------------------------------------------------------------- reminders

export const REMINDER_DAYS_BEFORE = 30;

export interface ReminderDevice {
  id: string;
  test_frequency_months: number | null;
  due_reminder_sent_for: string | null;
  last_pass_date: string | null;
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Devices whose next test is due within 30 days (or already overdue) and
 * whose office reminder for that due date hasn't gone. Overdue devices are
 * reminded once too, so a device that slipped through still gets rebooked.
 */
export function remindersDue(devices: ReminderDevice[], today: string): Array<{ id: string; dueDate: string }> {
  const [y, m, d] = today.split("-").map(Number);
  const horizon = new Date(y, m - 1, d + REMINDER_DAYS_BEFORE);
  const out: Array<{ id: string; dueDate: string }> = [];
  for (const dev of devices) {
    const due = computeNextDueDate(dev.last_pass_date, Number(dev.test_frequency_months) || 12);
    if (!due) continue;
    const dueKey = dayKey(due);
    if (due > horizon) continue;
    if (dev.due_reminder_sent_for === dueKey) continue;
    out.push({ id: dev.id, dueDate: dueKey });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function deviceAddress(d: {
  address_line1?: string | null;
  suburb?: string | null;
  postcode?: string | null;
  sites?: { address_line1?: string | null; suburb?: string | null; postcode?: string | null } | null;
}): string {
  const own = [d.address_line1, d.suburb, d.postcode].filter(Boolean).join(", ");
  if (own) return own;
  const s = d.sites;
  return s ? [s.address_line1, s.suburb, s.postcode].filter(Boolean).join(", ") : "";
}
