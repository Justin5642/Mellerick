// Staff licences (2 Dec 2026, migration 0129, a draft until applied). Pure rules shared by the pages,
// the routes and the reminders cron — no database access here.
//
// Each person keeps their own licences and tickets (RLS: own rows only; an
// admin sees everyone's). A photo of the card lives in the private
// `staff-licences` bucket at <staff_id>/<licence_id>/<ts>.jpg. Driver's and
// heavy vehicle licences are kept WITHOUT a photo (number, class, expiry only).
// No money anywhere.

import { escapeHtml } from "./html";

export const LICENCE_TYPE_KEYS = [
  "plumbing_licence",
  "white_card",
  "first_aid",
  "cpr",
  "working_at_heights",
  "confined_space",
  "traffic_control",
  "plant_ticket",
  "hrwl",
  "drivers_licence",
  "heavy_vehicle_licence",
  "other",
] as const;
export type LicenceType = (typeof LICENCE_TYPE_KEYS)[number];

export interface LicenceTypeInfo {
  key: LicenceType;
  label: string;
  /** false = no photo is ever kept (driver's / heavy vehicle). */
  photo: boolean;
  /**
   * "plumbing" = the plumbing class picker; "free" = a free-text class;
   * "units" = units of competency off a certificate (kept in `classes`; the reader since 0137, a draft until applied); null = none.
   */
  classes: "plumbing" | "free" | "units" | null;
  classHint?: string;
  /** true = it normally doesn't expire, so the expiry box is optional and starts empty. */
  usuallyNoExpiry?: boolean;
}

export const LICENCE_TYPES: LicenceTypeInfo[] = [
  { key: "plumbing_licence", label: "Plumbing licence / registration", photo: true, classes: "plumbing" },
  { key: "white_card", label: "White Card", photo: true, classes: "units", usuallyNoExpiry: true },
  { key: "first_aid", label: "First aid", photo: true, classes: "units" },
  { key: "cpr", label: "CPR", photo: true, classes: "units" },
  { key: "working_at_heights", label: "Working at heights", photo: true, classes: "units" },
  { key: "confined_space", label: "Confined space", photo: true, classes: "units" },
  { key: "traffic_control", label: "Traffic control", photo: true, classes: "units" },
  { key: "plant_ticket", label: "Excavator / plant ticket", photo: true, classes: "free", classHint: "e.g. Excavator, Skid steer, Roller" },
  { key: "hrwl", label: "High risk work licence", photo: true, classes: "free", classHint: "e.g. LF (forklift), WP (EWP), DG (dogging)" },
  { key: "drivers_licence", label: "Driver's licence", photo: false, classes: "free", classHint: "e.g. C, LR, MR" },
  { key: "heavy_vehicle_licence", label: "Heavy vehicle licence", photo: false, classes: "free", classHint: "e.g. HR, HC, MC" },
  { key: "other", label: "Other", photo: true, classes: "free", classHint: "Optional" },
];

export const PLUMBING_CLASSES = [
  "Sanitary",
  "Drainage",
  "Water supply",
  "Roofing (stormwater)",
  "Gas fitting",
  "Type A gas appliance servicing",
  "Backflow prevention",
  "Thermostatic mixing valves (TMV)",
  "Mechanical services",
  "Fire protection",
  "Irrigation",
] as const;

export const NAME_MAX = 100;
export const NUMBER_MAX = 100;
export const CLASS_MAX = 60;
export const CLASSES_MAX = 20;
/** Reminders go at these many days before expiry (the nearest one once if one was missed). */
export const REMINDER_DAYS = [60, 30, 7] as const;
export const EXPIRING_SOON_DAYS = 60;
/** A leaver's licences and photos are deleted this many months after they left. */
export const LEAVER_KEEP_MONTHS = 12;
export const MAX_LICENCE_PHOTO_BYTES = 5 * 1024 * 1024;
export const ISSUER_MAX = 200;
export const LICENCE_BUCKET = "staff-licences";

export function licenceTypeInfo(key: string): LicenceTypeInfo | undefined {
  return LICENCE_TYPES.find((t) => t.key === key);
}

export function isLicenceType(key: unknown): key is LicenceType {
  return typeof key === "string" && (LICENCE_TYPE_KEYS as readonly string[]).includes(key);
}

export function typeAllowsPhoto(key: string): boolean {
  return licenceTypeInfo(key)?.photo ?? true;
}

export interface StaffLicence {
  id: string;
  staff_id: string;
  licence_type: LicenceType;
  custom_name: string | null;
  classes: string[];
  licence_number: string | null;
  expiry_date: string | null;
  photo_path: string | null;
  /** 0137 (a draft until applied): absent on a database without it. */
  issued_on?: string | null;
  issuer?: string | null;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Columns the app reads. The reminder bookkeeping is the cron's alone. */
export const LICENCE_COLUMNS =
  "id, staff_id, licence_type, custom_name, classes, licence_number, expiry_date, photo_path, verified_by, verified_at, created_at, updated_at";
/** With 0137's issue date and issuer (a draft until applied) — retried as LICENCE_COLUMNS without it. */
export const LICENCE_COLUMNS_WITH_CERT = `${LICENCE_COLUMNS}, issued_on, issuer`;

/** The database has no issued_on / issuer yet (before 0137). */
export function isMissingCertColumn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code !== "42703" && error.code !== "PGRST204") return false;
  return /issued_on|issuer/.test(error.message ?? "");
}

/** "White Card", or the name typed for "Other". */
export function licenceTitle(l: Pick<StaffLicence, "licence_type" | "custom_name">): string {
  if (l.licence_type === "other") return l.custom_name?.trim() || "Other licence";
  return licenceTypeInfo(l.licence_type)?.label ?? "Licence";
}

/** Whole days from today to the expiry (Melbourne date keys). Negative = expired. */
export function daysUntil(expiry: string, todayKey: string): number {
  const a = Date.UTC(+todayKey.slice(0, 4), +todayKey.slice(5, 7) - 1, +todayKey.slice(8, 10));
  const b = Date.UTC(+expiry.slice(0, 4), +expiry.slice(5, 7) - 1, +expiry.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

export type LicenceStatus = "current" | "expiring" | "expired" | "no_expiry";

/** Expired = the expiry date is before today; the card is valid ON its expiry date. */
export function licenceStatus(expiry: string | null, todayKey: string): LicenceStatus {
  if (!expiry) return "no_expiry";
  const d = daysUntil(expiry, todayKey);
  if (d < 0) return "expired";
  if (d <= EXPIRING_SOON_DAYS) return "expiring";
  return "current";
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Mar 2027" for a YYYY-MM-DD key. */
export function expiryLabel(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return `${d} ${MON[m - 1]} ${y}`;
}

export function statusLabel(expiry: string | null, todayKey: string): string {
  const s = licenceStatus(expiry, todayKey);
  if (s === "no_expiry" || !expiry) return "No expiry";
  const d = daysUntil(expiry, todayKey);
  if (s === "expired") return d === -1 ? "Expired yesterday" : `Expired ${expiryLabel(expiry)}`;
  if (d === 0) return "Expires today";
  if (s === "expiring") return d === 1 ? "Expires tomorrow" : `Expires in ${d} days`;
  return `Current to ${expiryLabel(expiry)}`;
}

function isDateKey(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 1950 && y <= 2100;
}

function cleanClasses(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const c of v) {
    if (typeof c !== "string") return null;
    const t = c.trim().replace(/\s+/g, " ");
    if (!t) continue;
    if (t.length > CLASS_MAX) return null;
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.length > CLASSES_MAX ? null : out;
}

export interface LicenceFields {
  licence_type: LicenceType;
  custom_name: string | null;
  classes: string[];
  licence_number: string | null;
  expiry_date: string | null;
}

/** 0137's columns (a draft until applied), written separately so a database without them still saves the rest. */
export interface CertFields {
  issued_on: string | null;
  issuer: string | null;
}

export type ParseResult = { ok: true; fields: LicenceFields; cert: CertFields } | { ok: false; error: string };

/**
 * A licence from a request body ({type, customName, classes, number, expiry}).
 * Fixed sentences only. The photo travels separately (POST …/photo).
 */
export function parseLicenceBody(body: unknown): ParseResult {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!isLicenceType(b.type)) return { ok: false, error: "Pick the type of licence." };
  const customName = typeof b.customName === "string" ? b.customName.trim() : "";
  if (b.type === "other" && !customName) return { ok: false, error: "Give the licence a name." };
  if (customName.length > NAME_MAX) return { ok: false, error: "The licence name is too long." };
  const number = typeof b.number === "string" ? b.number.trim() : "";
  if (number.length > NUMBER_MAX) return { ok: false, error: "The licence number is too long." };
  const classes = cleanClasses(b.classes);
  if (!classes) return { ok: false, error: "Those classes couldn't be saved — keep each one short, 20 at most." };
  let expiry: string | null = null;
  if (b.expiry !== undefined && b.expiry !== null && b.expiry !== "") {
    if (!isDateKey(b.expiry)) return { ok: false, error: "The expiry date isn't a real date." };
    expiry = b.expiry;
  }
  let issued: string | null = null;
  if (b.issued !== undefined && b.issued !== null && b.issued !== "") {
    if (!isDateKey(b.issued)) return { ok: false, error: "The issue date isn't a real date." };
    issued = b.issued;
  }
  const issuer = typeof b.issuer === "string" ? b.issuer.trim().replace(/\s+/g, " ") : "";
  if (issuer.length > ISSUER_MAX) return { ok: false, error: "The name of who issued it is too long." };
  const info = licenceTypeInfo(b.type);
  return {
    ok: true,
    cert: { issued_on: issued, issuer: issuer || null },
    fields: {
      licence_type: b.type,
      custom_name: b.type === "other" ? customName : null,
      classes: info?.classes ? classes : [],
      licence_number: number || null,
      expiry_date: expiry,
    },
  };
}

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

/** The storage key for a new photo: <staff_id>/<licence_id>/<ts>.jpg (0129's folder rule). */
export function licencePhotoPath(staffId: string, licenceId: string, now = Date.now(), ext = "jpg"): string {
  return `${staffId}/${licenceId}/${now}.${ext}`;
}

/** The photo belongs to this licence of this person (never trust a path from a client). */
export function isLicencePhotoPath(staffId: string, licenceId: string, path: string | null | undefined): boolean {
  return typeof path === "string" && path.startsWith(`${staffId}/${licenceId}/`) && !path.includes("..");
}

export type LicenceImageMime = "image/jpeg" | "image/png" | "image/webp";
/** A photo, or (0137, a draft until applied) a PDF of the card or certificate. */
export type LicenceFileMime = LicenceImageMime | "application/pdf";

/** Trust the bytes, not the claimed type. Photos only — no PDFs on this bucket. */
export function sniffLicenceImage(buf: Buffer): LicenceImageMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** A photo or a PDF — trust the bytes, not the claimed type. */
export function sniffLicenceFile(buf: Buffer): LicenceFileMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return sniffLicenceImage(buf);
}

export function extForMime(mime: LicenceFileMime): string {
  return mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
}

export function isPdfPath(path: string | null | undefined): boolean {
  return typeof path === "string" && /\.pdf$/i.test(path);
}

// ── Certificates (Statements of Attainment) ─────────────────────────────────

/** Unit-of-competency codes → the ticket they are (Australian national units). */
const UNIT_TYPES: { pattern: RegExp; type: LicenceType }[] = [
  { pattern: /^(CPCCWHS1001|CPCWHS1001|CPCCOHS1001)/, type: "white_card" },
  { pattern: /^(HLTAID011|HLTAID003|HLTAID002|HLTFA311|HLTAID014|HLTAID012)/, type: "first_aid" },
  { pattern: /^(HLTAID009|HLTAID001|HLTAID010)/, type: "cpr" },
  { pattern: /^(RIIWHS204|CPCCCM2010|CPCCCM2006|MSMWHS217)/, type: "working_at_heights" },
  { pattern: /^(RIIWHS202|MSMPER205|MSMPER200|MSMWHS216|CPCCCM3001)/, type: "confined_space" },
  { pattern: /^(RIIWHS205|RIIWHS206|RIIWHS201)/, type: "traffic_control" },
  { pattern: /^(RIIMPO|RIIHAN|RIICCM|TLILIC|CPCCLDG|CPCCLRG)/, type: "plant_ticket" },
];

/**
 * The type the units on a certificate point to, or null when they point to
 * none or to more than one. Matching is on the code at the start of each unit
 * ("RIIWHS202E Enter and control access to confined spaces").
 */
export function typeForUnits(units: string[]): LicenceType | null {
  const found = new Set<LicenceType>();
  for (const u of units) {
    const code = u.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
    // TLILIC is a high risk work licence (forklift, EWP …), not a plant ticket.
    if (code.startsWith("TLILIC")) {
      found.add("hrwl");
      continue;
    }
    const hit = UNIT_TYPES.find((t) => t.pattern.test(code));
    if (hit) found.add(hit.type);
  }
  return found.size === 1 ? [...found][0] : null;
}

/**
 * How often a ticket is usually refreshed, in years — industry practice, not
 * the law, so it is only ever OFFERED as an expiry ("Use"), never filled in.
 */
export const USUAL_REFRESH_YEARS: Partial<Record<LicenceType, number>> = {
  first_aid: 3,
  cpr: 1,
  working_at_heights: 2,
  confined_space: 2,
  traffic_control: 3,
};

/** The issue date plus the usual refresher, or null. */
export function suggestedExpiry(type: LicenceType | "", issued: string | null | undefined): string | null {
  if (!type || !issued || !isDateKey(issued)) return null;
  const years = USUAL_REFRESH_YEARS[type];
  if (!years) return null;
  const [y, m, d] = issued.split("-").map(Number);
  const dt = new Date(Date.UTC(y + years, m - 1, d));
  // 29 Feb + n years lands on 1 Mar; keep 28 Feb instead.
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
}

/** Before 0129 is applied: the table (or the bucket's rows) don't exist. */
export function isLicencesNotReady(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export const NOT_READY = "Licences aren't switched on yet — they need the database change 0129.";

/** A fixed sentence for a refused write (the database's own text goes to the log). */
export function licenceWriteError(error: { code?: string | null; message?: string | null } | null | undefined): { status: number; error: string } {
  if (isLicencesNotReady(error)) return { status: 409, error: NOT_READY };
  const msg = error?.message ?? "";
  if (error?.code === "23514" && /without a photo/i.test(msg)) return { status: 400, error: "Driver's and heavy vehicle licences are kept without a photo." };
  if (error?.code === "23514") return { status: 400, error: "That licence couldn't be saved — check the details." };
  if (error?.code === "42501") return { status: 403, error: "You can only change your own licences." };
  if (error?.code === "23503") return { status: 400, error: "That staff member wasn't found." };
  return { status: 500, error: "The licence couldn't be saved. Try again." };
}

// ── Admin list ───────────────────────────────────────────────────────────────

const STATUS_ORDER: Record<LicenceStatus, number> = { expired: 0, expiring: 1, current: 2, no_expiry: 3 };

/** Expired first, then expiring soonest, then the rest (by expiry, then name). */
export function sortForAdmin<T extends Pick<StaffLicence, "expiry_date" | "licence_type" | "custom_name">>(
  rows: T[],
  todayKey: string,
  nameOf: (r: T) => string = () => "",
): T[] {
  return [...rows].sort((a, b) => {
    const sa = STATUS_ORDER[licenceStatus(a.expiry_date, todayKey)];
    const sb = STATUS_ORDER[licenceStatus(b.expiry_date, todayKey)];
    if (sa !== sb) return sa - sb;
    if (a.expiry_date && b.expiry_date && a.expiry_date !== b.expiry_date) return a.expiry_date < b.expiry_date ? -1 : 1;
    const n = nameOf(a).localeCompare(nameOf(b));
    return n !== 0 ? n : licenceTitle(a).localeCompare(licenceTitle(b));
  });
}

// ── Reminders ───────────────────────────────────────────────────────────────

export interface ReminderState {
  expiry_date: string | null;
  reminder_days_sent: number | null;
  reminder_expiry: string | null;
}

/**
 * Which reminder to send today, if any: the nearest of 60 / 30 / 7 days the
 * licence is inside, unless that one (or a nearer one) was already sent for
 * THIS expiry. A missed threshold is not sent late — only the nearest, once.
 * Nothing once expired (the admin summary covers those).
 */
export function reminderDue(l: ReminderState, todayKey: string): number | null {
  if (!l.expiry_date) return null;
  const d = daysUntil(l.expiry_date, todayKey);
  if (d < 0) return null;
  const due = [...REMINDER_DAYS].sort((a, b) => a - b).find((t) => d <= t);
  if (due === undefined) return null;
  const sameExpiry = l.reminder_expiry === l.expiry_date;
  if (sameExpiry && l.reminder_days_sent !== null && l.reminder_days_sent <= due) return null;
  return due;
}

function inDays(d: number): string {
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  return `in ${d} days`;
}

export function reminderPush(l: Pick<StaffLicence, "id" | "licence_type" | "custom_name" | "expiry_date">, todayKey: string) {
  const d = l.expiry_date ? daysUntil(l.expiry_date, todayKey) : 0;
  return {
    title: `Your ${licenceTitle(l)} expires ${inDays(d)}`,
    body: "Renew it and add the new card in My Licences.",
    data: { type: "licence_expiry", licenceId: l.id },
  };
}

export function reminderEmail(
  l: Pick<StaffLicence, "licence_type" | "custom_name" | "expiry_date">,
  firstName: string,
  todayKey: string,
  appUrl: string,
) {
  const title = licenceTitle(l);
  const d = l.expiry_date ? daysUntil(l.expiry_date, todayKey) : 0;
  const when = l.expiry_date ? expiryLabel(l.expiry_date) : "";
  const link = `${appUrl}/dashboard/my-licences`;
  const subject = `Your ${title} expires ${inDays(d)}`;
  const text = `Hi ${firstName},\n\nYour ${title} expires on ${when} (${inDays(d)}). Please renew it, then add the new card in My Licences: ${link}\n\nMellerick`;
  const html = `<p>Hi ${escapeHtml(firstName)},</p>
<p>Your <strong>${escapeHtml(title)}</strong> expires on <strong>${escapeHtml(when)}</strong> (${escapeHtml(inDays(d))}).</p>
<p>Please renew it, then add the new card in My Licences.</p>
<p><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-size:14px;">Open My Licences</a></p>`;
  return { subject, text, html };
}

export interface SummaryRow {
  staffName: string;
  title: string;
  expiry: string | null;
  verified: boolean;
}

/**
 * The Monday admin email: licences expired or expiring in the next 60 days,
 * and licences nobody has checked yet. Nothing to report → null (no email).
 */
export function adminSummaryEmail(rows: SummaryRow[], todayKey: string, appUrl: string) {
  const due = rows
    .filter((r) => r.expiry && licenceStatus(r.expiry, todayKey) !== "current")
    .sort((a, b) => (a.expiry! < b.expiry! ? -1 : a.expiry! > b.expiry! ? 1 : a.staffName.localeCompare(b.staffName)));
  const unchecked = rows.filter((r) => !r.verified).sort((a, b) => a.staffName.localeCompare(b.staffName) || a.title.localeCompare(b.title));
  if (due.length === 0 && unchecked.length === 0) return null;
  const link = `${appUrl}/dashboard/licences`;
  const dueLine = (r: SummaryRow) => `${r.staffName} — ${r.title}: ${statusLabel(r.expiry, todayKey)}`;
  const uncheckedLine = (r: SummaryRow) => `${r.staffName} — ${r.title}`;
  const parts: string[] = [];
  const htmlParts: string[] = [];
  if (due.length) {
    parts.push(`EXPIRED OR EXPIRING IN ${EXPIRING_SOON_DAYS} DAYS (${due.length})`, ...due.map((r) => `• ${dueLine(r)}`), "");
    htmlParts.push(
      `<h3 style="margin:16px 0 6px;font-size:15px;">Expired or expiring in the next ${EXPIRING_SOON_DAYS} days (${due.length})</h3><ul>${due
        .map((r) => `<li>${escapeHtml(dueLine(r))}</li>`)
        .join("")}</ul>`,
    );
  }
  if (unchecked.length) {
    parts.push(`NOT CHECKED YET (${unchecked.length})`, ...unchecked.map((r) => `• ${uncheckedLine(r)}`), "");
    htmlParts.push(
      `<h3 style="margin:16px 0 6px;font-size:15px;">Not checked yet (${unchecked.length})</h3><ul>${unchecked
        .map((r) => `<li>${escapeHtml(uncheckedLine(r))}</li>`)
        .join("")}</ul>`,
    );
  }
  const subject = `Staff licences: ${due.length} expired or expiring, ${unchecked.length} not checked`;
  const text = `${parts.join("\n")}\nOpen Licences: ${link}`;
  const html = `${htmlParts.join("")}<p style="margin-top:18px;"><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-size:14px;">Open Licences</a></p>`;
  return { subject, text, html };
}

export interface AlertRow {
  staffName: string;
  title: string;
  expiry: string;
}

/**
 * The admins' alert on a day a staff member's licence reaches a reminder
 * point (60 / 30 / 7 days) — the same moment the staff member is reminded
 * (Justin, 2 Dec 2026: "notify admin should one of the licences be expiring
 * shortly"). One email a day listing them all; nothing due → null.
 */
export function adminExpiryAlertEmail(rows: AlertRow[], todayKey: string, appUrl: string) {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.expiry.localeCompare(b.expiry) || a.staffName.localeCompare(b.staffName));
  const line = (r: AlertRow) => `${r.staffName} — ${r.title}: expires ${expiryLabel(r.expiry)} (${inDays(daysUntil(r.expiry, todayKey))})`;
  const link = `${appUrl}/dashboard/licences`;
  const subject =
    sorted.length === 1
      ? `Licence expiring: ${sorted[0].staffName} — ${sorted[0].title}`
      : `${sorted.length} staff licences expiring soon`;
  const text = `${sorted.map((r) => `• ${line(r)}`).join("\n")}\n\nThey have been reminded too. Open Licences: ${link}`;
  const html = `<p>Staff licences coming up for renewal:</p><ul>${sorted.map((r) => `<li>${escapeHtml(line(r))}</li>`).join("")}</ul>
<p>They have been reminded too.</p>
<p><a href="${escapeHtml(link)}" style="background:#2563eb;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-size:14px;">Open Licences</a></p>`;
  return { subject, text, html };
}

/** Monday in Melbourne — the day the admin summary goes. */
export function isMondayKey(todayKey: string): boolean {
  const [y, m, d] = todayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() === 1;
}

/** A leaver's licences are deleted once this long after they left. */
export function leaverPurgeDue(leftAt: string, now: Date): boolean {
  const left = new Date(leftAt);
  if (Number.isNaN(left.getTime())) return false;
  const cutoff = new Date(left);
  cutoff.setUTCMonth(cutoff.getUTCMonth() + LEAVER_KEEP_MONTHS);
  return now.getTime() >= cutoff.getTime();
}

export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] || "there";
}
