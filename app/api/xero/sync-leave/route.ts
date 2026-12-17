import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { PayrollAccessError } from "@/lib/xero-payroll-import";
import { syncLeaveFromXero } from "@/lib/xero-leave-sync";
import { reportError } from "@/lib/monitoring";

// Xero reads may wait and retry when Xero says "slow down".
export const maxDuration = 120;

// The Schedule page's "Sync leave from Xero" button (office/admin). No timer:
// Justin, 17 Dec 2026 — "We can just press Sync when we need it to be updated."
// staff_leave is admin-only by RLS, so after the role check the sync writes
// with the service role (as the sick-day route does); it writes only what Xero
// holds, for staff paired with a Xero employee.
export async function POST(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  try {
    const result = await syncLeaveFromXero(createAdminClient(), dateKeyInBusinessTZ(new Date()));
    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === "Xero not connected") {
      return NextResponse.json({ error: "Xero isn't connected — connect it in Settings first." }, { status: 409 });
    }
    if (err instanceof PayrollAccessError) {
      return NextResponse.json(
        { error: "Xero hasn't allowed payroll access — reconnect Xero in Settings, then try again." },
        { status: 409 }
      );
    }
    console.error("Xero leave sync error:", err);
    reportError(err, { route: "api/xero/sync-leave", integration: "xero" });
    return NextResponse.json({ error: "Couldn't sync leave from Xero. Try again in a minute." }, { status: 500 });
  }
}
