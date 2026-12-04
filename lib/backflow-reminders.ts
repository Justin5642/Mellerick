// The office's 30-day reminder for backflow tests (0136, a draft until applied). Pure: picks the
// contact for each device and builds the one email. No money.

import { escapeHtml } from "./html";
import { deviceAddress } from "./backflow-report";
import { getDeviceTypeLabel } from "./backflow";

export interface ReminderTest {
  test_date: string;
  result: string;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface ReminderRowSource {
  id: string;
  device_type: string;
  serial_number: string | null;
  location_description: string | null;
  address_line1: string | null;
  suburb: string | null;
  postcode: string | null;
  customers: { name: string | null; phone: string | null; mobile: string | null; email: string | null } | null;
  sites: { address_line1: string | null; suburb: string | null; postcode: string | null } | null;
  backflow_tests: ReminderTest[] | null;
}

export interface ReminderLine {
  deviceId: string;
  dueDate: string;
  address: string;
  device: string;
  lastTestDate: string | null;
  contact: string;
}

/** Latest pass date (what the due date counts from). */
export function lastPassDate(tests: ReminderTest[] | null | undefined): string | null {
  return (tests ?? []).filter((t) => t.result === "pass").map((t) => t.test_date).sort().pop() ?? null;
}

/** The contact recorded at the most recent test that has one, else the customer's. */
export function reminderContact(d: Pick<ReminderRowSource, "customers" | "backflow_tests">): string {
  const tests = [...(d.backflow_tests ?? [])].sort((a, b) => b.test_date.localeCompare(a.test_date));
  const t = tests.find((x) => x.contact_name || x.contact_phone || x.contact_email);
  const parts = t
    ? [t.contact_name, t.contact_phone, t.contact_email]
    : [d.customers?.name, d.customers?.mobile || d.customers?.phone, d.customers?.email];
  const text = parts.filter(Boolean).join(" · ");
  return text || "No contact on file";
}

export function reminderLine(d: ReminderRowSource, dueDate: string): ReminderLine {
  const tests = d.backflow_tests ?? [];
  const last = tests.map((t) => t.test_date).sort().pop() ?? null;
  const device = [getDeviceTypeLabel(d.device_type), d.serial_number ? `serial ${d.serial_number}` : null, d.location_description]
    .filter(Boolean)
    .join(" · ");
  return {
    deviceId: d.id,
    dueDate,
    address: deviceAddress(d) || d.customers?.name || "No address on file",
    device,
    lastTestDate: last,
    contact: reminderContact(d),
  };
}

function day(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function backflowReminderEmail(lines: ReminderLine[], todayKey: string, appUrl: string): { subject: string; html: string; text: string } | null {
  if (lines.length === 0) return null;
  const overdue = lines.filter((l) => l.dueDate < todayKey).length;
  const subject = `Backflow tests to book: ${lines.length} due within 30 days${overdue ? ` (${overdue} overdue)` : ""}`;
  const row = (l: ReminderLine) => {
    const link = `${appUrl}/dashboard/backflow/${l.deviceId}`;
    return `<li style="margin-bottom:10px"><strong>${escapeHtml(l.address)}</strong> — due ${escapeHtml(day(l.dueDate))}${l.dueDate < todayKey ? " <span style=\"color:#b91c1c\">(overdue)</span>" : ""}<br/>${escapeHtml(l.device)}<br/>Contact: ${escapeHtml(l.contact)}<br/>Last test: ${escapeHtml(l.lastTestDate ? day(l.lastTestDate) : "none on record")} · <a href="${escapeHtml(link)}">Open device</a></li>`;
  };
  const html = `<p>These backflow devices are due for their test within 30 days. Book each one in before it's due.</p><ul>${lines.map(row).join("")}</ul><p><a href="${escapeHtml(`${appUrl}/dashboard/backflow`)}">Open the backflow register</a></p>`;
  const text = [
    "These backflow devices are due for their test within 30 days:",
    "",
    ...lines.map((l) => `- ${l.address} — due ${day(l.dueDate)}${l.dueDate < todayKey ? " (overdue)" : ""}\n  ${l.device}\n  Contact: ${l.contact}\n  Last test: ${l.lastTestDate ? day(l.lastTestDate) : "none on record"}`),
    "",
    `${appUrl}/dashboard/backflow`,
  ].join("\n");
  return { subject, html, text };
}
