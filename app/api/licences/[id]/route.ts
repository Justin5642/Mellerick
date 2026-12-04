import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid, licenceWriteError, parseLicenceBody, typeAllowsPhoto } from "@/lib/staff-licences";
import { loadLicence, removePhoto, writeWithCert } from "@/lib/staff-licences-api";

// One licence (0129, a draft until applied): PATCH changes its type / name / classes / number /
// expiry, DELETE removes it and its photo. As the CALLER — RLS lets a person
// reach only their own (an admin anyone's). A staff member's change to the
// number, expiry, photo or type clears the admin's "checked" mark (0129's
// trigger). Changing to a driver's / heavy vehicle licence drops the photo.

const ROLES = ["admin", "office", "technician"] as const;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Licence not found." }, { status: 404 });
  const parsed = parseLicenceBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const supabase = await callerClient(request);
  const existing = await loadLicence(supabase, id);
  if (!existing.ok) return existing.response;

  const oldPhoto = existing.licence.photo_path;
  const dropPhoto = !typeAllowsPhoto(parsed.fields.licence_type) && !!oldPhoto;
  const patch = { ...parsed.fields, ...(dropPhoto ? { photo_path: null } : {}) };
  const { data, error } = await writeWithCert(parsed.cert, (cert) =>
    supabase.from("staff_licences").update({ ...patch, ...cert }).eq("id", id).select("id"),
  );
  if (error || !data?.length) {
    const refusal = error ? licenceWriteError(error) : { status: 403, error: "You can only change your own licences." };
    if (refusal.status === 500) {
      console.error("licences: update failed:", error?.message);
      reportError(error, { route: "api/licences/[id]" });
    }
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  if (dropPhoto) await removePhoto(supabase, oldPhoto);
  const saved = await loadLicence(supabase, id);
  if (!saved.ok) return saved.response;
  return NextResponse.json({ licence: saved.licence, photoAllowed: typeAllowsPhoto(saved.licence.licence_type) });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Licence not found." }, { status: 404 });

  const supabase = await callerClient(request);
  const existing = await loadLicence(supabase, id);
  if (!existing.ok) return existing.response;
  const oldPhoto = existing.licence.photo_path;
  const { data, error } = await supabase.from("staff_licences").delete().eq("id", id).select("id");
  if (error || !data?.length) {
    const refusal = error ? licenceWriteError(error) : { status: 403, error: "You can only change your own licences." };
    if (refusal.status === 500) console.error("licences: delete failed:", error?.message);
    return NextResponse.json({ error: refusal.error === "The licence couldn't be saved. Try again." ? "The licence couldn't be deleted. Try again." : refusal.error }, { status: refusal.status });
  }
  await removePhoto(supabase, oldPhoto);
  return NextResponse.json({ ok: true });
}
