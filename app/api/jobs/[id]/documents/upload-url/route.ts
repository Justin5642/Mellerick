import { NextRequest, NextResponse } from "next/server";
import { requireOnJob } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuidLike } from "@/lib/job-purchase-orders";
import { directUploadPath, planDirectUpload } from "@/lib/job-document-upload";

// Step 1 of a large document upload from the phone (camera inspection reports,
// plans, photos — Dec 2026; videos go by Drive/Dropbox link; rules and the whole flow in
// lib/job-document-upload.ts). The job's crew (lead or crew) and office/admin
// only (requireOnJob). The SERVER picks the storage path — `{job}/{ts}_{name}`,
// never a money-file shape — and asks storage for a signed upload URL as the
// CALLER, so the bucket's insert policy is checked as them. Nothing is written
// to job_documents until /complete has checked what arrived.

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: jobId } = await params;
  if (!isUuidLike(jobId)) return NextResponse.json({ error: "That job isn't there any more." }, { status: 404 });
  const guard = await requireOnJob(request, jobId);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const plan = planDirectUpload({ fileName: body?.fileName, size: body?.size, contentType: body?.contentType });
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 });

  try {
    const supabase = await callerClient(request);
    const path = directUploadPath(jobId, plan.fileName);
    const { data, error } = await supabase.storage.from("job-documents").createSignedUploadUrl(path);
    if (error || !data?.signedUrl) {
      console.error("job document upload url failed:", error);
      return NextResponse.json({ error: "Couldn't start the upload. Try again." }, { status: 502 });
    }
    return NextResponse.json({ path, signedUrl: data.signedUrl, contentType: plan.contentType, fileName: plan.fileName });
  } catch (err) {
    console.error("job document upload url error:", err);
    reportError(err, { route: "api/jobs/documents/upload-url" });
    return NextResponse.json({ error: "Couldn't start the upload. Try again." }, { status: 500 });
  }
}
