import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { loadNavBadges } from "@/lib/nav-badges";

// Sidebar counts for office/admin (lib/nav-badges.ts): counts only, every read
// as the CALLER (RLS). The browser keeps the answer for two minutes.
export async function GET(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  try {
    const badges = await loadNavBadges(await callerClient(request));
    return NextResponse.json({ badges }, { headers: { "Cache-Control": "private, max-age=120" } });
  } catch (err) {
    reportError(err, { route: "api/nav-badges" });
    return NextResponse.json({ badges: {} }, { headers: { "Cache-Control": "private, max-age=60" } });
  }
}
