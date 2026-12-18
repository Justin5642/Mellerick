import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { recordSnapshot } from "@/lib/overhead-data";

// Records a dated snapshot of the overhead rate and each loaded cost, if they
// changed since the latest one (cost_rate_snapshots, 0142 — a draft, not
// applied yet). The overhead routes do this themselves; Staff → Cost & Leave
// writes wages straight from the browser, so it calls this after saving.
// Admin only.

export async function POST(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim() : "Wages changed";
  try {
    const db = await callerClient(request);
    const snapshot = await recordSnapshot(db, guard.userId, reason);
    return NextResponse.json({ snapshot });
  } catch (err) {
    console.error("rate snapshot error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/overhead/snapshot" });
    return NextResponse.json({ error: "Couldn't record the rates. Try again." }, { status: 500 });
  }
}
