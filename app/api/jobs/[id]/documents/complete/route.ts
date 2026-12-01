import { NextRequest, NextResponse } from "next/server";
import { requireOnJob } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuidLike } from "@/lib/job-purchase-orders";
import { isFolderNotSwitchedOn, parseDocumentFolder } from "@/lib/document-folders";
import {
  MAX_DIRECT_UPLOAD_BYTES,
  UPLOAD_ERRORS,
  fileNameFromPath,
  isDirectUploadPath,
  kindInfo,
  kindOfPath,
  sniffDirectUpload,
  sniffMatches,
} from "@/lib/job-document-upload";

// Step 3 of a large document upload from the phone (lib/job-document-upload.ts):
// the file is already in the job-documents bucket at the path /upload-url
// picked. Checks — as the CALLER throughout — that the path is one of this
// job's upload paths, the object is there, within the size limit and really a
// PDF / photo / video by its first bytes (anything else is removed again), then
// adds the job_documents row. RLS decides the row (0065/0074/0117: the job's
// crew may add one that isn't office-only); a technician asking for office-only
// is refused here first. Idempotent: a retry after a lost answer finds the row.

type Ctx = { params: Promise<{ id: string }> };

export const maxDuration = 30;

const CHECK_FAILED = "Couldn't check the upload. Try again.";

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: jobId } = await params;
  if (!isUuidLike(jobId)) return NextResponse.json({ error: "That job isn't there any more." }, { status: 404 });
  const guard = await requireOnJob(request, jobId);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const path = body?.path;
  if (!isDirectUploadPath(jobId, path)) return NextResponse.json({ error: UPLOAD_ERRORS.path }, { status: 400 });
  const officeOnly = body?.officeOnly === true;
  if (officeOnly && guard.role !== "office" && guard.role !== "admin") {
    return NextResponse.json({ error: UPLOAD_ERRORS.officeOnly }, { status: 403 });
  }
  const folder = body && "folder" in body ? parseDocumentFolder(body.folder) : null;
  if (folder === undefined) return NextResponse.json({ error: UPLOAD_ERRORS.folder }, { status: 400 });
  const expected = kindOfPath(path);
  if (!expected) return NextResponse.json({ error: UPLOAD_ERRORS.path }, { status: 400 });

  try {
    const supabase = await callerClient(request);
    const bucket = supabase.storage.from("job-documents");

    const { data: existing } = await supabase.from("job_documents").select("id, file_name").eq("storage_path", path).maybeSingle();
    if (existing) return NextResponse.json({ id: existing.id, fileName: existing.file_name });

    const { data: info, error: infoError } = await bucket.info(path);
    if (infoError || !info) return NextResponse.json({ error: UPLOAD_ERRORS.missing }, { status: 409 });
    const meta = info as { size?: number | null; metadata?: { size?: number } | null };
    const size = Number(meta.size ?? meta.metadata?.size ?? NaN);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_DIRECT_UPLOAD_BYTES) {
      await bucket.remove([path]).catch(() => {});
      return NextResponse.json({ error: size > MAX_DIRECT_UPLOAD_BYTES ? UPLOAD_ERRORS.size : UPLOAD_ERRORS.empty }, { status: 400 });
    }

    // The first bytes, read through a short-lived signed URL with a Range
    // header (never the whole file — it may be 200 MB).
    const { data: signed, error: signError } = await bucket.createSignedUrl(path, 60);
    if (signError || !signed?.signedUrl) {
      console.error("job document complete: sign failed", signError);
      return NextResponse.json({ error: CHECK_FAILED }, { status: 502 });
    }
    let head: Uint8Array;
    try {
      const res = await fetch(signed.signedUrl, { headers: { Range: "bytes=0-15" }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      head = new Uint8Array(await res.arrayBuffer()).slice(0, 16);
    } catch (e) {
      console.error("job document complete: head read failed", e);
      return NextResponse.json({ error: CHECK_FAILED }, { status: 502 });
    }
    const actual = sniffDirectUpload(head);
    if (!sniffMatches(expected, actual)) {
      await bucket.remove([path]).catch(() => {});
      return NextResponse.json({ error: UPLOAD_ERRORS.sniff }, { status: 400 });
    }

    const fileName = fileNameFromPath(path);
    const docRow = {
      job_id: jobId,
      uploaded_by: guard.userId,
      storage_path: path,
      file_name: fileName,
      file_size: size,
      file_type: kindInfo(actual!).contentType,
      office_only: officeOnly,
    };
    let { data: row, error: rowError } = await supabase.from("job_documents").insert({ ...docRow, folder }).select("id").single();
    // Before the drafted 0126 (Plans, Repairs) is applied: saved under Other rather than lost.
    let filed = folder;
    if (isFolderNotSwitchedOn(rowError)) {
      filed = null;
      ({ data: row, error: rowError } = await supabase.from("job_documents").insert(docRow).select("id").single());
    }
    if (rowError || !row) {
      console.error("job document complete: row insert failed", rowError);
      await bucket.remove([path]).catch(() => {});
      return NextResponse.json({ error: "Couldn't save the document. Try again." }, { status: 500 });
    }
    return NextResponse.json({ id: row.id, fileName, folder: filed });
  } catch (err) {
    console.error("job document complete error:", err);
    reportError(err, { route: "api/jobs/documents/complete" });
    return NextResponse.json({ error: CHECK_FAILED }, { status: 500 });
  }
}
