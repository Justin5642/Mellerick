import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import {
  LICENCE_COLUMNS,
  LICENCE_COLUMNS_WITH_CERT,
  isLicencesNotReady,
  isMissingCertColumn,
  isUuid,
  licenceWriteError,
  parseLicenceBody,
  typeAllowsPhoto,
} from "@/lib/staff-licences";
import { loadLicence, writeWithCert } from "@/lib/staff-licences-api";

// Staff licences (0129, a draft until applied). GET = the caller's own licences, or with ?all=1 every
// active staff member's (ADMIN only — office sees only their own, like anyone).
// POST = add one (a client id makes a retry answer the same row). Every read
// and write runs as the CALLER: RLS keeps a person to their own rows.

const ROLES = ["admin", "office", "technician"] as const;

export async function GET(request: NextRequest) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const all = request.nextUrl.searchParams.get("all") === "1";
  if (all && guard.role !== "admin") {
    return NextResponse.json({ error: "Only admins can see everyone's licences." }, { status: 403 });
  }

  const supabase = await callerClient(request);
  const list = (columns: string) => {
    const q = supabase.from("staff_licences").select(columns as typeof LICENCE_COLUMNS).order("created_at", { ascending: true });
    return all ? q : q.eq("staff_id", guard.userId);
  };
  let { data, error } = await list(LICENCE_COLUMNS_WITH_CERT);
  // Before 0137 (a draft until applied): no issued_on / issuer.
  if (isMissingCertColumn(error)) ({ data, error } = await list(LICENCE_COLUMNS));
  if (error) {
    if (isLicencesNotReady(error)) return NextResponse.json({ ready: false, licences: [] });
    console.error("licences: list failed:", error.message);
    return NextResponse.json({ error: "The licences couldn't be loaded." }, { status: 500 });
  }
  if (!all) return NextResponse.json({ ready: true, licences: data ?? [] });

  const { data: staff, error: staffError } = await supabase
    .from("profiles")
    .select("id, full_name, role, is_active")
    .order("full_name", { ascending: true });
  if (staffError) {
    console.error("licences: staff list failed:", staffError.message);
    return NextResponse.json({ error: "The staff list couldn't be loaded." }, { status: 500 });
  }
  const active = (staff ?? []).filter((s) => s.is_active !== false);
  const activeIds = new Set(active.map((s) => s.id));
  return NextResponse.json({
    ready: true,
    licences: (data ?? []).filter((l) => activeIds.has((l as { staff_id: string }).staff_id)),
    staff: active.map((s) => ({ id: s.id, full_name: s.full_name, role: s.role })),
  });
}

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, [...ROLES]);
  if (!guard.ok) return guard.response;
  const body = await request.json().catch(() => null);
  const parsed = parseLicenceBody(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const staffId = body?.staffId ?? guard.userId;
  if (!isUuid(staffId)) return NextResponse.json({ error: "That staff member wasn't found." }, { status: 400 });
  if (staffId !== guard.userId && guard.role !== "admin") {
    return NextResponse.json({ error: "You can only add your own licences." }, { status: 403 });
  }
  const id = body?.id === undefined ? crypto.randomUUID() : body.id;
  if (!isUuid(id)) return NextResponse.json({ error: "The licence id isn't valid." }, { status: 400 });

  const supabase = await callerClient(request);
  const { error } = await writeWithCert(parsed.cert, (cert) =>
    supabase.from("staff_licences").insert({ id, staff_id: staffId, ...parsed.fields, ...cert }),
  );
  if (error) {
    // A retry of the same add: answer the row already saved (if it is theirs to see).
    if (error.code === "23505") {
      const existing = await loadLicence(supabase, id);
      if (existing.ok && existing.licence.staff_id === staffId) {
        return NextResponse.json({ licence: existing.licence, photoAllowed: typeAllowsPhoto(existing.licence.licence_type) });
      }
    }
    const refusal = licenceWriteError(error);
    if (refusal.status === 500) {
      console.error("licences: insert failed:", error.message);
      reportError(error, { route: "api/licences" });
    }
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  const saved = await loadLicence(supabase, id);
  if (!saved.ok) return saved.response;
  return NextResponse.json({ licence: saved.licence, photoAllowed: typeAllowsPhoto(saved.licence.licence_type) });
}
