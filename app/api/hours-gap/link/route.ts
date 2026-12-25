import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";

// Reports → Hours gap → "Not paired with Xero": an admin pairs a Xero employee
// with an app staff member (or unpairs them). The link lives where the payroll
// import keeps it — staff_cost_profiles.xero_employee_id (0101, admin-only by
// RLS) — written as the CALLER. The report's own copy of the pairing
// (xero_payroll_employees, 0145 — a draft) is service-role-only, so it is
// updated with the service role after the admin's write succeeded.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as { xeroEmployeeId?: unknown; staffId?: unknown } | null;
  const xeroEmployeeId = typeof body?.xeroEmployeeId === "string" ? body.xeroEmployeeId.trim() : "";
  const staffId = body?.staffId === null ? null : typeof body?.staffId === "string" ? body.staffId : undefined;
  if (!xeroEmployeeId || xeroEmployeeId.length > 64 || staffId === undefined || (staffId !== null && !UUID.test(staffId))) {
    return NextResponse.json({ error: "Pick a Xero employee and a staff member." }, { status: 400 });
  }

  const db = await callerClient(request);
  const cleared = await db.from("staff_cost_profiles").update({ xero_employee_id: null }).eq("xero_employee_id", xeroEmployeeId);
  if (cleared.error) {
    console.error("hours gap link: clearing old link failed", cleared.error.message);
    return NextResponse.json({ error: "Couldn't save the pairing." }, { status: 500 });
  }
  if (staffId) {
    const { error } = await db.from("staff_cost_profiles").upsert({ staff_id: staffId, xero_employee_id: xeroEmployeeId }, { onConflict: "staff_id" });
    if (error) {
      console.error("hours gap link: saving failed", error.message);
      return NextResponse.json({ error: "Couldn't save the pairing." }, { status: 500 });
    }
  }

  const admin = createAdminClient();
  if (staffId) await admin.from("xero_payroll_employees").update({ staff_id: null, match_how: null }).eq("staff_id", staffId);
  const { error } = await admin
    .from("xero_payroll_employees")
    .update({ staff_id: staffId, match_how: staffId ? "linked" : null })
    .eq("id", xeroEmployeeId);
  if (error) {
    console.error("hours gap link: report copy failed", error.message);
    return NextResponse.json({ error: "Saved — it shows on the report after the next Sync from Xero." }, { status: 202 });
  }
  return NextResponse.json({ ok: true });
}
