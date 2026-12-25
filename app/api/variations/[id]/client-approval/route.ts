import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { isExtraWorkNotSwitchedOn } from "@/lib/extra-work";
import {
  EXTRA_WORK_NOT_ON,
  MAX_DOC_BYTES,
  clientApprovalDocPath,
  extForMime,
  isUuid,
  parseClientApproval,
  sniffApprovalDoc,
} from "@/lib/extra-work-office";

// The client's written approval of a variation (0144, a draft): who, when,
// how, and optionally the document (an email printed to PDF, a signed form, a
// screenshot of a text). Office/admin only — 0144's trigger keeps these columns
// office-only too. Everything runs AS THE CALLER: the document is uploaded to
// job-documents at {job}/variations/client-approval-…, a path
// storage_object_is_money_document() hides from technicians.
//
//   PATCH  multipart: name, date (YYYY-MM-DD), method, file? — records it
//   GET    a 1-hour signed link to the recorded document

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "That variation wasn't found.";

export const maxDuration = 30;

export async function GET(request: NextRequest, { params }: Ctx) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  const db = await callerClient(request);
  const { data, error } = await db.from("job_variations").select("id, client_approval_doc_path").eq("id", id).maybeSingle();
  if (error) {
    if (isExtraWorkNotSwitchedOn(error)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
    console.error("client approval read error:", error);
    return NextResponse.json({ error: "Couldn't open the document. Try again." }, { status: 500 });
  }
  const path = (data as { client_approval_doc_path?: string | null } | null)?.client_approval_doc_path;
  if (!data || !path) return NextResponse.json({ error: "No approval document is attached." }, { status: 404 });
  const { data: signed, error: sErr } = await db.storage.from("job-documents").createSignedUrl(path, 3600);
  if (sErr || !signed?.signedUrl) {
    console.error("client approval signing error:", sErr);
    return NextResponse.json({ error: "Couldn't open the document. Try again." }, { status: 500 });
  }
  return NextResponse.json({ url: signed.signedUrl });
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Fill in who approved it, when and how." }, { status: 400 });
  const parsed = parseClientApproval(
    { name: form.get("name"), date: form.get("date"), method: form.get("method") },
    dateKeyInBusinessTZ(new Date()),
  );
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const file = form.get("file");
  let bytes: Uint8Array | null = null;
  let mime: ReturnType<typeof sniffApprovalDoc> = null;
  if (file && typeof file !== "string" && file.size > 0) {
    if (file.size > MAX_DOC_BYTES) return NextResponse.json({ error: "The document is too large (over 5 MB)." }, { status: 413 });
    bytes = new Uint8Array(await file.arrayBuffer());
    mime = sniffApprovalDoc(bytes);
    if (!mime) return NextResponse.json({ error: "Attach a PDF or a photo (JPEG, PNG or WebP)." }, { status: 415 });
  }

  try {
    const db = await callerClient(request);
    const { data: v, error: readErr } = await db
      .from("job_variations")
      .select("id, job_id, status, client_approval_doc_path")
      .eq("id", id)
      .maybeSingle();
    if (readErr) {
      if (isExtraWorkNotSwitchedOn(readErr)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
      throw readErr;
    }
    if (!v) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    const variation = v as { id: string; job_id: string; status: string; client_approval_doc_path: string | null };
    if (variation.status === "rejected") return NextResponse.json({ error: "This variation was rejected." }, { status: 409 });

    let path: string | null = null;
    if (bytes && mime) {
      path = clientApprovalDocPath(variation.job_id, id, Date.now(), extForMime(mime));
      const { error: upErr } = await db.storage.from("job-documents").upload(path, bytes, { contentType: mime, upsert: false });
      if (upErr) {
        console.error("client approval upload error:", upErr);
        reportError(upErr, { route: "api/variations/client-approval" });
        return NextResponse.json({ error: "The document didn't upload. Try again." }, { status: 502 });
      }
    }

    const patch: Record<string, unknown> = { ...parsed.value };
    if (path) patch.client_approval_doc_path = path;
    const { data: updated, error } = await db
      .from("job_variations")
      .update(patch)
      .eq("id", id)
      .select("id, client_approved_name, client_approved_at, client_approval_method, client_approval_doc_path");
    if (error || !updated?.length) {
      if (path) {
        const { error: rmErr } = await db.storage.from("job-documents").remove([path]);
        if (rmErr) console.error("client approval document not removed after a refused update:", rmErr);
      }
      if (error && isExtraWorkNotSwitchedOn(error)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
      if (error) throw error;
      return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    }
    // The document it replaces (this variation's own only).
    const old = variation.client_approval_doc_path;
    if (path && old && old !== path && old.startsWith(`${variation.job_id}/variations/client-approval-${id}-`)) {
      const { error: rmErr } = await db.storage.from("job-documents").remove([old]);
      if (rmErr) console.error("old client approval document not removed:", rmErr);
    }
    return NextResponse.json({ ok: true, variation: updated[0] });
  } catch (err) {
    console.error("client approval error:", err);
    reportError(err, { route: "api/variations/client-approval" });
    return NextResponse.json({ error: "Couldn't save the client's approval. Try again." }, { status: 500 });
  }
}
