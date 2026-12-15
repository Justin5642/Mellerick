import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireCronSecret } from "@/lib/api/guards";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { PayrollAccessError } from "@/lib/xero-payroll-import";
import { syncLeaveFromXero } from "@/lib/xero-leave-sync";
import { reportError } from "@/lib/monitoring";

// Xero reads may wait and retry when Xero says "slow down".
export const maxDuration = 120;

// Every two hours: leave and RDOs approved (or changed, or cancelled) in Xero
// Payroll reach staff_leave, so the schedule shows who is away.
export async function GET(request: NextRequest) {
  const guard = requireCronSecret(request);
  if (!guard.ok) return guard.response;

  try {
    const result = await syncLeaveFromXero(createAdminClient(), dateKeyInBusinessTZ(new Date()));
    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === "Xero not connected") {
      return NextResponse.json({ skipped: true, reason: "Xero not connected" });
    }
    if (err instanceof PayrollAccessError) {
      return NextResponse.json({ skipped: true, reason: "Xero payroll access not granted" });
    }
    console.error("Xero leave sync error:", err);
    reportError(err, { route: "api/xero/sync-leave", integration: "xero", cron: true });
    return NextResponse.json({ error: "Xero leave sync failed" }, { status: 500 });
  }
}
