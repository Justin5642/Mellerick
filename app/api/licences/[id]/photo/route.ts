import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import {
  LICENCE_BUCKET,
  MAX_LICENCE_PHOTO_BYTES,
  extForMime,
  isUuid,
  licencePhotoPath,
  licenceWriteError,
  sniffLicenceFile,
  typeAllowsPhoto,
} from "@/lib/staff-licences";
import { loadLicence, removePhoto } from "@/lib/staff-licences-api";

// A licence's photo or PDF (0129; PDFs from 0137, a draft until applied). POST (multipart, field "file") uploads a new photo
// AS THE CALLER to <staff_id>/<licence_id>/<ts>.jpg — the bucket's policy
// lets a person write only their own folder (an admin anyone's) — sets
// photo_path, then removes the old file. GET answers a 1-hour signed URL,
// signed as the caller (so only the owner or an admin gets one).

export const maxDuration = 30;
const ROLES = ["admin", "office", "technician"] as const;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Licence not found." }, { status: 404 });
  const supabase = await callerClient(request);
  const existing = await loadLicence(supabase, id);
  if (!existing.ok) return existing.response;
  if (!existing.licence.photo_path) return NextResponse.json({ error: "This licence has no photo." }, { status: 404 });
  const { data, error } = await supabase.storage.from(LICENCE_BUCKET).createSignedUrl(existing.licence.photo_path, 3600);
  if (error || !data?.signedUrl) {
    console.error("licences: signing failed:", error?.message);
    return NextResponse.json({ error: "The photo couldn't be opened." }, { status: 500 });
  }
  return NextResponse.json({ url: data.signedUrl });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Licence not found." }, { status: 404 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Take or choose a photo or PDF first." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The file was empty." }, { status: 400 });
  if (file.size > MAX_LICENCE_PHOTO_BYTES) return NextResponse.json({ error: "This file is too large (over 5 MB)." }, { status: 413 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffLicenceFile(bytes);
  if (!mime) return NextResponse.json({ error: "Only a photo (JPEG, PNG or WebP) or a PDF can be saved." }, { status: 415 });

  const supabase = await callerClient(request);
  const existing = await loadLicence(supabase, id);
  if (!existing.ok) return existing.response;
  const licence = existing.licence;
  const oldPhoto = licence.photo_path;
  if (!typeAllowsPhoto(licence.licence_type)) {
    return NextResponse.json({ error: "Driver's and heavy vehicle licences are kept without a photo." }, { status: 400 });
  }

  const path = licencePhotoPath(licence.staff_id, licence.id, Date.now(), extForMime(mime));
  const { error: uploadError } = await supabase.storage.from(LICENCE_BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
  if (uploadError) {
    console.error("licences: upload failed:", uploadError.message);
    // Before 0137 (a draft until applied) the bucket takes photos only.
    if (mime === "application/pdf" && /mime|type/i.test(uploadError.message ?? "")) {
      return NextResponse.json({ error: "PDFs can't be saved yet — take a photo of it instead for now." }, { status: 409 });
    }
    reportError(uploadError, { route: "api/licences/[id]/photo" });
    return NextResponse.json({ error: "The photo couldn't be uploaded. Try again." }, { status: 500 });
  }
  const { data, error } = await supabase.from("staff_licences").update({ photo_path: path }).eq("id", id).select("id");
  if (error || !data?.length) {
    await removePhoto(supabase, path);
    const refusal = error ? licenceWriteError(error) : { status: 403, error: "You can only change your own licences." };
    if (refusal.status === 500) console.error("licences: photo_path update failed:", error?.message);
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  // The new photo is saved: only now does the old file go.
  if (oldPhoto && oldPhoto !== path) await removePhoto(supabase, oldPhoto);
  const saved = await loadLicence(supabase, id);
  if (!saved.ok) return saved.response;
  return NextResponse.json({ licence: saved.licence });
}
