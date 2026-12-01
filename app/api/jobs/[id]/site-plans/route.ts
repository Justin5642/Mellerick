import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuidLike } from "@/lib/job-purchase-orders";
import { loadSitePlans } from "@/lib/site-plans";

// "From other jobs at this site" on the Documents tab (Justin, 1 Dec 2026: "a
// Plans folder so we can have all the plans and everything for that site
// accessible from within the app"). The Plans of every OTHER job at this job's
// site, read-only. Any active user — the Documents tab shows on view-only jobs
// too — and every read is as the CALLER, so RLS decides exactly what they
// could read anyway: job_documents' select policy (0065/0117) never returns an
// office-only row to a technician, and a limited-access account (0110) sees
// only its own jobs. Office-only documents are also filtered out explicitly,
// for everyone: this list is for the crew's plans. No money: names, sizes,
// dates, job numbers and storage paths (the client signs a URL as itself).

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;
  const { id: jobId } = await params;
  if (!isUuidLike(jobId)) return NextResponse.json({ error: "That job isn't there any more." }, { status: 404 });
  try {
    const supabase = await callerClient(request);
    const result = await loadSitePlans(supabase, jobId);
    if (!result.ok) {
      console.error("site plans read failed:", result.error);
      return NextResponse.json({ error: "Couldn't load the site's plans." }, { status: 500 });
    }
    return NextResponse.json({ plans: result.plans });
  } catch (err) {
    console.error("site plans error:", err);
    reportError(err, { route: "api/jobs/site-plans" });
    return NextResponse.json({ error: "Couldn't load the site's plans." }, { status: 500 });
  }
}
