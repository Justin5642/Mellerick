import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCronSecret } from "@/lib/api/guards";
import { getFromAddress, getReplyTo, getResend } from "@/lib/resend";
import { appUrl } from "@/lib/env";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { reportError } from "@/lib/monitoring";
import { remindersDue } from "@/lib/backflow-report";
import { backflowReminderEmail, lastPassDate, reminderLine, type ReminderRowSource } from "@/lib/backflow-reminders";

// Daily (vercel.json): one email to the active office and admin staff listing
// every active backflow device due within 30 days (or overdue) that hasn't
// been reminded for that due date — address, device, contact, last test.
// Each device is then stamped (due_reminder_sent_for, 0136, a draft until applied) so it goes once
// per due date. Service role only after the cron secret; counts and fixed
// sentences in the answer; reportError gets tags only.

export const maxDuration = 60;

type DeviceRow = ReminderRowSource & { test_frequency_months: number | null; due_reminder_sent_for: string | null };

export async function GET(request: NextRequest) {
  const guard = requireCronSecret(request);
  if (!guard.ok) return guard.response;
  const route = "api/backflow/reminders";
  const admin = createAdminClient();
  const todayKey = dateKeyInBusinessTZ(new Date());

  const devices: DeviceRow[] = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin
        .from("backflow_devices")
        .select(
          "id, device_type, serial_number, location_description, address_line1, suburb, postcode, test_frequency_months, due_reminder_sent_for, customers(name, phone, mobile, email), sites(address_line1, suburb, postcode), backflow_tests(test_date, result, contact_name, contact_phone, contact_email)"
        )
        .eq("is_active", true)
        .order("id")
        .range(from, from + 999);
      if (error) {
        if (error.code === "42703" || error.code === "PGRST204") return NextResponse.json({ skipped: true });
        throw new Error(error.message);
      }
      devices.push(...((data ?? []) as unknown as DeviceRow[]));
      if (!data || data.length < 1000) break;
    }
  } catch (err) {
    console.error("backflow reminders: read failed:", err instanceof Error ? err.message : "unknown");
    reportError(err, { route, cron: true });
    return NextResponse.json({ error: "Backflow reminder check failed" }, { status: 500 });
  }

  const due = remindersDue(
    devices.map((d) => ({
      id: d.id,
      test_frequency_months: d.test_frequency_months,
      due_reminder_sent_for: d.due_reminder_sent_for,
      last_pass_date: lastPassDate(d.backflow_tests),
    })),
    todayKey
  );
  if (due.length === 0) return NextResponse.json({ ok: true, due: 0, emailed: false });

  const byId = new Map(devices.map((d) => [d.id, d]));
  const lines = due.map((x) => reminderLine(byId.get(x.id)!, x.dueDate));

  const { data: staff, error: staffError } = await admin
    .from("profiles")
    .select("email")
    .in("role", ["office", "admin"])
    .eq("is_active", true);
  const to = [...new Set((staff ?? []).map((s) => (s.email ?? "").trim().toLowerCase()).filter(Boolean))];
  if (staffError || to.length === 0) {
    if (staffError) reportError(new Error(staffError.message), { route, cron: true });
    return NextResponse.json({ ok: false, due: due.length, emailed: false }, { status: staffError ? 500 : 200 });
  }

  const email = backflowReminderEmail(lines, todayKey, appUrl())!;
  try {
    const { error } = await getResend().emails.send({ from: getFromAddress(), to, replyTo: getReplyTo(), ...email });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("backflow reminders: email failed:", err instanceof Error ? err.message : "unknown");
    reportError(err, { route, integration: "resend", cron: true });
    return NextResponse.json({ error: "Backflow reminder email failed" }, { status: 502 });
  }

  // Stamp each device with the due date it was reminded about.
  let stamped = 0;
  for (const x of due) {
    const { error } = await admin.from("backflow_devices").update({ due_reminder_sent_for: x.dueDate }).eq("id", x.id);
    if (!error) stamped++;
  }
  return NextResponse.json({ ok: true, due: due.length, emailed: true, stamped });
}
