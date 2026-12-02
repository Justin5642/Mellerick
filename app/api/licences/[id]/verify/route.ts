import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { isUuid, licenceWriteError } from "@/lib/staff-licences";
import { loadLicence } from "@/lib/staff-licences-api";

// Admin "Mark checked" / "Unmark" (0129, a draft until applied). requireAdmin — office can't — and
// the write runs as the caller, where 0129's trigger stamps verified_by with
// the admin and the time with now().

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Licence not found." }, { status: 404 });
  const body = await request.json().catch(() => null);
  const verified = body?.verified !== false;

  const supabase = await callerClient(request);
  const existing = await loadLicence(supabase, id);
  if (!existing.ok) return existing.response;
  const patch = verified ? { verified_at: new Date().toISOString(), verified_by: guard.userId } : { verified_at: null, verified_by: null };
  const { data, error } = await supabase.from("staff_licences").update(patch).eq("id", id).select("id");
  if (error || !data?.length) {
    const refusal = error ? licenceWriteError(error) : { status: 403, error: "Only admins can mark a licence checked." };
    if (refusal.status === 500) console.error("licences: verify failed:", error?.message);
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  const saved = await loadLicence(supabase, id);
  if (!saved.ok) return saved.response;
  return NextResponse.json({ licence: saved.licence });
}
