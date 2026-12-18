import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isOverheadMissing, parseCostSettings } from "@/lib/overhead";
import { recordSnapshot } from "@/lib/overhead-data";

// Company cost settings for the overhead calculator (cost_settings from 0142
// — a draft, not applied yet): super, payroll tax, leave, workers comp
// classes, billable ratios, margin floor. Admin only, written as the caller.

export async function PATCH(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const parsed = parseCostSettings(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const db = await callerClient(request);
    const { data, error } = await db
      .from("cost_settings")
      .update({ ...parsed.update, updated_by: guard.userId, updated_at: new Date().toISOString() })
      .eq("id", true)
      .select("*")
      .maybeSingle();
    if (error) {
      if (isOverheadMissing(error.code)) {
        return NextResponse.json({ error: "The overhead calculator isn't switched on yet." }, { status: 409 });
      }
      console.error("cost settings update failed:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't save the settings. Try again." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Couldn't save the settings. Try again." }, { status: 500 });
    const snapshot = await recordSnapshot(db, guard.userId, "Changed cost settings");
    return NextResponse.json({ settings: data, snapshot });
  } catch (err) {
    console.error("cost settings update error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/overhead/settings" });
    return NextResponse.json({ error: "Couldn't save the settings. Try again." }, { status: 500 });
  }
}
