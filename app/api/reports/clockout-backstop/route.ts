import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCronSecret } from "@/lib/api/guards";
import { getFromAddress, getReplyTo, getResend } from "@/lib/resend";
import { appUrl } from "@/lib/env";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { reportError, reportFailure } from "@/lib/monitoring";
import { backstopPush, buildBackstopEmail, groupByStaff } from "@/lib/clockout-backstop";
import { loadAdminEmails, loadUnfixedSignOuts } from "@/lib/clockout-backstop-data";
import { sendPushToUser } from "@/lib/push";

export const maxDuration = 60;

// Clock-out backstop (29 Nov 2026): 7:00 am Melbourne, Mon–Fri (vercel.json).
// Every WORK clock still running from a previous day (lib/clockout-backstop.ts):
//   • one email to the ACTIVE ADMINS (Justin: admins only) — recipients read
//     from profiles, never written in source (the repo is public);
//   • one push to each technician with items: "You didn't sign out yesterday".
// Nothing to report → nothing sent. Service role only after the cron secret.
// Answers are counts and fixed sentences — no names, hours or money.

export async function GET(request: NextRequest) {
  const guard = requireCronSecret(request);
  if (!guard.ok) return guard.response;

  const admin = createAdminClient();
  const todayKey = dateKeyInBusinessTZ(new Date());

  let items;
  try {
    items = await loadUnfixedSignOuts(admin, todayKey);
  } catch (err) {
    console.error("clock-out backstop: read failed:", err);
    reportError(err, { route: "api/reports/clockout-backstop", cron: true });
    return NextResponse.json({ error: "Clock-out check failed" }, { status: 500 });
  }
  if (items.length === 0) return NextResponse.json({ items: 0, emailed: false, pushed: 0 });

  // Pushes first, each on its own: one person's failure never stops the rest or the email.
  let pushed = 0;
  let pushFailures = 0;
  for (const group of groupByStaff(items)) {
    const push = backstopPush(group.items, todayKey);
    if (!push) continue;
    try {
      const result = await sendPushToUser(admin, group.staffId, push);
      if (result.sent > 0) pushed++;
      if (result.failed > 0) pushFailures++;
    } catch (err) {
      pushFailures++;
      console.error("clock-out backstop: push failed:", err instanceof Error ? err.message : "unknown");
    }
  }
  if (pushFailures > 0) reportFailure("Clock-out backstop: some pushes failed", { route: "api/reports/clockout-backstop", integration: "expo-push", cron: true });

  let emailed = false;
  try {
    const to = await loadAdminEmails(admin);
    const email = buildBackstopEmail(items, appUrl());
    if (to.length > 0 && email) {
      const { error } = await getResend().emails.send({ from: getFromAddress(), to, replyTo: getReplyTo(), subject: email.subject, html: email.html, text: email.text });
      if (error) throw new Error(error.message);
      emailed = true;
    }
  } catch (err) {
    console.error("clock-out backstop: email failed:", err);
    reportError(err, { route: "api/reports/clockout-backstop", integration: "resend", cron: true });
    return NextResponse.json({ error: "Clock-out email failed", items: items.length, pushed }, { status: 500 });
  }

  return NextResponse.json({ items: items.length, emailed, pushed });
}
