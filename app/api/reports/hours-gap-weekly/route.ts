import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCronSecret } from "@/lib/api/guards";
import { getFromAddress, getReplyTo, getResend } from "@/lib/resend";
import { appUrl } from "@/lib/env";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { reportError } from "@/lib/monitoring";
import { syncHoursFromXero, HoursAccessError } from "@/lib/xero-hours-sync";
import { loadDirectorEmails, loadHoursGapWeeks } from "@/lib/hours-gap-data";
import { periodReadyToEmail } from "@/lib/hours-gap";
import { buildHoursGapEmail } from "@/lib/hours-gap-email";

export const maxDuration = 120;

// The hours gap's daily check (vercel.json, once a day). Syncs from Xero, then —
// once the latest pay week's timesheets are approved for everyone paired who
// has been on timesheets lately — emails the ACTIVE DIRECTORS once for that
// week (hours_gap_emails, 0145 — a draft, not applied yet). Recipients are read
// from profiles, never written in source. Service role only after the cron
// secret. Answers counts and fixed sentences — no names, hours or money.

export async function GET(request: NextRequest) {
  const guard = requireCronSecret(request);
  if (!guard.ok) return guard.response;

  const admin = createAdminClient();
  const todayKey = dateKeyInBusinessTZ(new Date());

  let synced = false;
  try {
    await syncHoursFromXero(admin, todayKey);
    synced = true;
  } catch (err) {
    // The sync records its own sentence for the page; the email can still go
    // from what was synced before.
    if (!(err instanceof HoursAccessError) && !(err instanceof Error && err.message === "Xero not connected")) {
      reportError(err, { route: "api/reports/hours-gap-weekly", integration: "xero", cron: true });
    }
  }

  const weeks = await loadHoursGapWeeks({ db: admin, count: 1, costs: true, todayKey });
  if (!weeks.ok) return NextResponse.json({ synced, emailed: false, skipped: weeks.missing ? "not switched on" : "load failed" });

  const report = weeks.current;
  if (!periodReadyToEmail(report, weeks.recentlyOnTimesheets, todayKey)) return NextResponse.json({ synced, emailed: false, waiting: true });

  const sent = await admin.from("hours_gap_emails").select("period_start").eq("period_start", report.period.start).maybeSingle();
  if (sent.error) return NextResponse.json({ synced, emailed: false, skipped: "state unreadable" });
  if (sent.data) return NextResponse.json({ synced, emailed: false, alreadySent: true });

  try {
    const to = await loadDirectorEmails(admin);
    if (!to.length) return NextResponse.json({ synced, emailed: false, noDirectors: true });
    const email = buildHoursGapEmail(report, `${appUrl()}/dashboard/reports/hours-gap?week=${report.period.start}`);
    const { error } = await getResend().emails.send({ from: getFromAddress(), to, replyTo: getReplyTo(), subject: email.subject, html: email.html, text: email.text });
    if (error) throw new Error(error.message);
    const recorded = await admin.from("hours_gap_emails").insert({ period_start: report.period.start });
    if (recorded.error) console.error("hours gap email: sent but not recorded", recorded.error.message);
  } catch (err) {
    console.error("hours gap email failed:", err instanceof Error ? err.message : err);
    reportError(err, { route: "api/reports/hours-gap-weekly", integration: "resend", cron: true });
    return NextResponse.json({ error: "Hours gap email failed", synced }, { status: 500 });
  }
  return NextResponse.json({ synced, emailed: true });
}
