import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isOverheadMissing, parseEmployeeSheet, settingsFromRow } from "@/lib/overhead";
import { recordSnapshot } from "@/lib/overhead-data";

// One employee's cost sheet (overhead calculator). Writes staff_cost_profiles
// — the same row Staff → Cost & Leave edits, so wages have one home — with
// the sheet columns from 0142 (a draft, not applied yet). Admin only,
// written as the caller (staff_cost_profiles is admin-only by RLS, 0014).
// Creates the row if the person has none yet.

export async function PATCH(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const body = await request.json().catch(() => null);
  try {
    const db = await callerClient(request);
    const { data: settingsRow, error: settingsErr } = await db.from("cost_settings").select("workers_comp_classes").eq("id", true).maybeSingle();
    if (settingsErr) {
      if (isOverheadMissing(settingsErr.code)) {
        return NextResponse.json({ error: "The overhead calculator isn't switched on yet." }, { status: 409 });
      }
      throw settingsErr;
    }
    const classKeys = settingsFromRow(settingsRow as Record<string, unknown> | null).workers_comp_classes.map((c) => c.key);
    const parsed = parseEmployeeSheet(body, classKeys);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { error } = await db
      .from("staff_cost_profiles")
      .upsert({ staff_id: parsed.staffId, ...parsed.update, updated_by: guard.userId, updated_at: new Date().toISOString() }, { onConflict: "staff_id" });
    if (error) {
      if (isOverheadMissing(error.code)) {
        return NextResponse.json({ error: "The overhead calculator isn't switched on yet." }, { status: 409 });
      }
      console.error("employee cost sheet save failed:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't save the cost sheet. Try again." }, { status: 500 });
    }
    const snapshot = await recordSnapshot(db, guard.userId, "Changed an employee cost sheet");
    return NextResponse.json({ ok: true, snapshot });
  } catch (err) {
    console.error("employee cost sheet save error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/overhead/employees" });
    return NextResponse.json({ error: "Couldn't save the cost sheet. Try again." }, { status: 500 });
  }
}
