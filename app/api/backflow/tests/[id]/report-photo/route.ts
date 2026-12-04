import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { createAdminClient } from "@/lib/supabase/admin";

// A one-hour link to a test's signed report photo (0136, a draft until applied). The test is read as
// the CALLER first (RLS decides who may see it); only then is the link made.

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const db = await callerClient(request);
  const { data: test } = await db.from("backflow_tests").select("id, report_photo_path").eq("id", id).maybeSingle();
  if (!test?.report_photo_path) return NextResponse.json({ error: "This test has no report photo." }, { status: 404 });

  const { data, error } = await createAdminClient().storage.from("backflow-certificates").createSignedUrl(test.report_photo_path, 3600);
  if (error || !data?.signedUrl) {
    console.error("backflow report photo link failed:", error?.message);
    return NextResponse.json({ error: "The report photo couldn't be opened." }, { status: 502 });
  }
  // ?open=1 (a link on the device page) goes straight to the photo.
  if (request.nextUrl.searchParams.get("open") === "1") return NextResponse.redirect(data.signedUrl);
  return NextResponse.json({ url: data.signedUrl });
}
