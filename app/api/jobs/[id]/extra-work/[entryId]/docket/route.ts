import { NextRequest, NextResponse } from "next/server";
import { requireOnJob } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/monitoring";
import { isExtraWorkNotSwitchedOn } from "@/lib/extra-work";
import { EXTRA_WORK_NOT_ON, extForMime, extraWorkDocketPath, isUuid, sniffImage } from "@/lib/extra-work-office";

// A supplier docket for a piece of extra work (0144, a draft). The phone sends
// it through its outbox: multipart, fields `photo` (JPEG/PNG/WebP ≤ 5 MB) and
// `materialId` (the phone's uuid, so a retry is answered as saved).
//
// A docket shows prices, so the photo is a MONEY DOCUMENT: stored in
// job-documents at {job}/expense-receipt-extra-work-{entry}-{ts}.{ext}, which
// storage_object_is_money_document() hides from technicians — who therefore
// can't upload it themselves, and 0144's guard keeps docket_photo_path out of
// their own writes. So, in this order:
//   1. requireOnJob (office, or on this job's crew);
//   2. the entry is read AS THE CALLER (RLS: theirs to see), must be on this
//      job, not yet decided, and theirs (or the caller is office/admin);
//   3. the bytes are checked, then uploaded with the service role;
//   4. the material row (name "Docket") is inserted with the service role, and
//      the file removed again if that fails.
// The crew never get the photo back.

type Ctx = { params: Promise<{ id: string; entryId: string }> };

const NOT_FOUND = "That extra work isn't on this job any more. Refresh to see it.";
const MAX_BYTES = 5 * 1024 * 1024;

export const maxDuration = 30;

export async function POST(request: NextRequest, { params }: Ctx) {
  const { id: jobId, entryId } = await params;
  const guard = await requireOnJob(request, jobId);
  if (!guard.ok) return guard.response;
  const isOffice = guard.role === "office" || guard.role === "admin";
  if (!isUuid(entryId)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });

  const form = await request.formData().catch(() => null);
  const materialId = form?.get("materialId");
  if (!isUuid(materialId)) return NextResponse.json({ error: "The docket is missing its id. Try again." }, { status: 400 });
  const file = form?.get("photo");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Take a photo of the docket first." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The photo was empty." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "The photo is too large (over 5 MB)." }, { status: 413 });

  try {
    const db = await callerClient(request);
    const { data: entry, error: readError } = await db
      .from("extra_work_entries")
      .select("id, job_id, raised_by, outcome")
      .eq("id", entryId)
      .eq("job_id", jobId)
      .maybeSingle();
    if (readError) {
      if (isExtraWorkNotSwitchedOn(readError)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
      throw readError;
    }
    if (!entry) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    if (!isOffice && entry.raised_by !== guard.userId) {
      return NextResponse.json({ error: "Only whoever recorded this extra work can add its docket." }, { status: 403 });
    }

    const admin = createAdminClient();
    // Already saved (a retry from the outbox)?
    const { data: existing, error: existErr } = await admin.from("extra_work_materials").select("id, entry_id").eq("id", materialId).maybeSingle();
    if (existErr) throw existErr;
    if (existing) {
      if (existing.entry_id !== entryId) return NextResponse.json({ error: "That docket belongs to other extra work." }, { status: 409 });
      return NextResponse.json({ ok: true, saved: { id: materialId } });
    }
    if (entry.outcome) return NextResponse.json({ error: "The office has already dealt with this extra work." }, { status: 409 });

    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(bytes);
    if (!mime) return NextResponse.json({ error: "Only a photo (JPEG, PNG or WebP) can be saved." }, { status: 415 });

    const path = extraWorkDocketPath(jobId, entryId, Date.now(), extForMime(mime));
    const { error: upErr } = await admin.storage.from("job-documents").upload(path, bytes, { contentType: mime, upsert: false });
    if (upErr) {
      console.error("extra work docket upload error:", upErr);
      reportError(upErr, { route: "api/jobs/extra-work/docket" });
      return NextResponse.json({ error: "The photo didn't upload. Check the connection and try again." }, { status: 502 });
    }

    const { error: insErr } = await admin.from("extra_work_materials").insert({
      id: materialId,
      entry_id: entryId,
      job_id: jobId,
      name: "Docket",
      docket_photo_path: path,
      created_by: guard.userId,
    });
    if (insErr) {
      const { error: rmErr } = await admin.storage.from("job-documents").remove([path]);
      if (rmErr) console.error("extra work docket photo not removed after a refused insert:", rmErr);
      if (insErr.code === "23505") return NextResponse.json({ ok: true, saved: { id: materialId } });
      throw insErr;
    }
    return NextResponse.json({ ok: true, saved: { id: materialId } });
  } catch (err) {
    console.error("extra work docket error:", err);
    reportError(err, { route: "api/jobs/extra-work/docket" });
    return NextResponse.json({ error: "Couldn't attach the docket. Try again." }, { status: 500 });
  }
}
