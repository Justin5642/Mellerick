import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCronSecret } from "@/lib/api/guards";
import { getFromAddress, getReplyTo, getResend } from "@/lib/resend";
import { appUrl } from "@/lib/env";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { reportError, reportFailure } from "@/lib/monitoring";
import { sendPushToUser } from "@/lib/push";
import {
  adminSummaryEmail,
  firstName,
  adminExpiryAlertEmail,
  isMondayKey,
  leaverPurgeDue,
  licenceTitle,
  reminderDue,
  reminderEmail,
  reminderPush,
} from "@/lib/staff-licences";
import { LicencesNotReady, loadAllLicences, loadDepartures, loadStaff, purgeLeaver, recordReminder } from "@/lib/staff-licences-data";

export const maxDuration = 60;

// Staff licences, daily (vercel.json 21:10 UTC ≈ 8 am Melbourne). Three jobs,
// each on its own so one failure never stops the rest:
//   1. Expiry reminders to the licence holder — push + email at 60 / 30 / 7
//      days out (the nearest one once if a threshold was missed). Recorded in
//      reminder_days_sent / reminder_expiry so nothing repeats; a new expiry
//      resets it (the trigger in 0129).
//   1b. The same day, one email to the ACTIVE ADMINS listing every licence
//      that reached a reminder point (Justin, 2 Dec 2026). A reminder counts
//      as sent once it reached the holder OR the admins.
//   2. Mondays: one summary email to the ACTIVE ADMINS (read from profiles —
//      no addresses in source): expired / expiring in 60 days, and unchecked.
//   3. Leavers: 12 months after deactivation (staff_departures, 0129), their
//      licences and photo files are deleted.
// Service role only after the cron secret. Answers are counts and fixed
// sentences; reportError gets tags only.

export async function GET(request: NextRequest) {
  const guard = requireCronSecret(request);
  if (!guard.ok) return guard.response;

  const admin = createAdminClient();
  const now = new Date();
  const todayKey = dateKeyInBusinessTZ(now);
  const route = "api/licences/reminders";

  let licences;
  let staff;
  try {
    licences = await loadAllLicences(admin);
    staff = await loadStaff(admin);
  } catch (err) {
    if (err instanceof LicencesNotReady) return NextResponse.json({ skipped: true });
    console.error("licences cron: read failed:", err instanceof Error ? err.message : "unknown");
    reportError(err, { route, cron: true });
    return NextResponse.json({ error: "Licence check failed" }, { status: 500 });
  }
  const byId = new Map(staff.map((s) => [s.id, s]));
  const isActive = (id: string) => byId.get(id)?.is_active !== false && byId.has(id);

  // 1. Reminders -----------------------------------------------------------
  let reminded = 0;
  let pushFailures = 0;
  let emailFailures = 0;
  const resendReady = !!process.env.RESEND_API_KEY;
  const adminTo = [
    ...new Set(
      staff
        .filter((s) => s.role === "admin" && s.is_active !== false)
        .map((s) => s.email?.trim())
        .filter((e): e is string => !!e && e.includes("@")),
    ),
  ];
  // Every licence that reached a reminder point today — the admins hear about
  // all of them in one email (below), whether or not the holder was reachable.
  const dueToday: { id: string; due: number; expiry: string; delivered: boolean; row: { staffName: string; title: string; expiry: string } }[] = [];
  for (const l of licences) {
    if (!isActive(l.staff_id)) continue;
    const due = reminderDue(l, todayKey);
    if (due === null || !l.expiry_date) continue;
    const person = byId.get(l.staff_id)!;
    let delivered = false;
    try {
      const result = await sendPushToUser(admin, l.staff_id, reminderPush(l, todayKey));
      if (result.sent > 0) delivered = true;
      if (result.failed > 0) pushFailures++;
    } catch (err) {
      pushFailures++;
      console.error("licences cron: push failed:", err instanceof Error ? err.message : "unknown");
    }
    const to = person.email?.trim();
    if (to && to.includes("@") && resendReady) {
      try {
        const email = reminderEmail(l, firstName(person.full_name), todayKey, appUrl());
        const { error } = await getResend().emails.send({ from: getFromAddress(), to: [to], replyTo: getReplyTo(), ...email });
        if (error) throw new Error(error.message);
        delivered = true;
      } catch (err) {
        emailFailures++;
        console.error("licences cron: email failed:", err instanceof Error ? err.message : "unknown");
      }
    }
    dueToday.push({
      id: l.id,
      due,
      expiry: l.expiry_date,
      delivered,
      row: { staffName: person.full_name?.trim() || "Unnamed", title: licenceTitle(l), expiry: l.expiry_date },
    });
  }

  // 1b. Tell the admins the same day ----------------------------------------
  let adminsAlerted = false;
  const alert = adminExpiryAlertEmail(dueToday.map((d) => d.row), todayKey, appUrl());
  if (alert && adminTo.length > 0 && resendReady) {
    try {
      const { error } = await getResend().emails.send({ from: getFromAddress(), to: adminTo, replyTo: getReplyTo(), ...alert });
      if (error) throw new Error(error.message);
      adminsAlerted = true;
    } catch (err) {
      emailFailures++;
      console.error("licences cron: admin alert failed:", err instanceof Error ? err.message : "unknown");
    }
  }

  // Recorded once it reached the holder or the admins; otherwise tomorrow tries again.
  for (const d of dueToday) {
    if (!d.delivered && !adminsAlerted) continue;
    try {
      await recordReminder(admin, d.id, d.due, d.expiry);
      reminded++;
    } catch (err) {
      console.error("licences cron: record failed:", err instanceof Error ? err.message : "unknown");
      reportError(err, { route, cron: true });
    }
  }
  if (pushFailures > 0) reportFailure("Licence reminders: some pushes failed", { route, integration: "expo-push", cron: true });
  if (emailFailures > 0) reportFailure("Licence reminders: some emails failed", { route, integration: "resend", cron: true });

  // 2. Monday admin summary --------------------------------------------------
  let summaryEmailed = false;
  if (isMondayKey(todayKey)) {
    try {
      const rows = licences
        .filter((l) => isActive(l.staff_id))
        .map((l) => ({
          staffName: byId.get(l.staff_id)?.full_name?.trim() || "Unnamed",
          title: licenceTitle(l),
          expiry: l.expiry_date,
          verified: !!l.verified_at,
        }));
      const email = adminSummaryEmail(rows, todayKey, appUrl());
      const to = adminTo;
      if (email && to.length > 0) {
        const { error } = await getResend().emails.send({ from: getFromAddress(), to, replyTo: getReplyTo(), ...email });
        if (error) throw new Error(error.message);
        summaryEmailed = true;
      }
    } catch (err) {
      console.error("licences cron: summary failed:", err instanceof Error ? err.message : "unknown");
      reportError(err, { route, integration: "resend", cron: true });
    }
  }

  // 3. Leavers, 12 months on --------------------------------------------------
  let purged = 0;
  try {
    const departures = await loadDepartures(admin);
    for (const d of departures) {
      if (isActive(d.staff_id) || !leaverPurgeDue(d.left_at, now)) continue;
      const theirs = licences.filter((l) => l.staff_id === d.staff_id);
      if (theirs.length === 0) continue;
      try {
        purged += await purgeLeaver(admin, d.staff_id, theirs.map((l) => l.photo_path ?? ""));
      } catch (err) {
        console.error("licences cron: leaver purge failed:", err instanceof Error ? err.message : "unknown");
        reportError(err, { route, cron: true, step: "leaver-purge" });
      }
    }
  } catch (err) {
    console.error("licences cron: departures read failed:", err instanceof Error ? err.message : "unknown");
    reportError(err, { route, cron: true, step: "leaver-purge" });
  }

  return NextResponse.json({ reminded, adminsAlerted, summaryEmailed, purged });
}
