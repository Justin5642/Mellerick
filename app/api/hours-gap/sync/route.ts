import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { HoursAccessError, HOURS_SCOPE_SENTENCE, NOT_CONNECTED_SENTENCE, SYNC_FAILED_SENTENCE, syncHoursFromXero } from "@/lib/xero-hours-sync";
import { reportError } from "@/lib/monitoring";

// Xero reads wait and retry when Xero says "slow down"; payslips are one call each.
export const maxDuration = 120;

// Reports → Hours gap → "Sync from Xero" (office/admin). The Xero copy is
// written by the service role only (0145, a draft), so after the role check
// the sync writes with it. Answers counts and fixed sentences — hours only.
export async function POST(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  try {
    const result = await syncHoursFromXero(createAdminClient(), dateKeyInBusinessTZ(new Date()));
    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof HoursAccessError) {
      return NextResponse.json({ error: HOURS_SCOPE_SENTENCE }, { status: 409 });
    }
    const notConnected = err instanceof Error && err.message === "Xero not connected";
    if (notConnected) {
      return NextResponse.json({ error: NOT_CONNECTED_SENTENCE }, { status: 409 });
    }
    console.error("hours gap sync error:", err instanceof Error ? err.message : err);
    reportError(err, { route: "api/hours-gap/sync", integration: "xero" });
    return NextResponse.json({ error: SYNC_FAILED_SENTENCE }, { status: 500 });
  }
}
