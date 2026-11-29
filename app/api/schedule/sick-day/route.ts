import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { isLeaveSourceMissing } from "@/lib/staff-leave";
import {
  existingSickLeave,
  isRealDateKey,
  isRemovableSickDay,
  otherFullDayLeave,
  sickDateProblem,
  sickDayRow,
  type LeaveRow,
} from "@/lib/sick-day";

// "Sick today" from the schedule board (29 Nov 2026; lib/sick-day.ts).
// POST {staffId, date} marks someone sick for the whole day; DELETE
// {staffId, date} (body or query) takes a one-day sick row off again.
//
// staff_leave is admin-only by RLS (0014) and stays that way; office takes the
// sick calls too, so this route checks office/admin FIRST and only then writes
// with the service role. It never reads notes or anything with a rate.

const LEAVE_COLUMNS = "id, staff_id, start_date, end_date, hours, start_time, end_time, leave_type, xero_leave_application_id";

const NOT_SWITCHED_ON = "Leave on the schedule isn't switched on in this database yet.";
const FAILED = "Couldn't save the sick day. Try again.";
const REMOVE_FAILED = "Couldn't remove the sick day. Try again.";

type Body = { staffId?: unknown; date?: unknown; leaveId?: unknown };

async function readBody(request: NextRequest): Promise<Body> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Body) : {};
  } catch {
    return {};
  }
}

/** The person must be an active profile — anyone who can appear on the board. */
async function activeStaff(admin: ReturnType<typeof createAdminClient>, staffId: string) {
  const { data, error } = await admin.from("profiles").select("id, is_active").eq("id", staffId).maybeSingle();
  if (error) {
    console.error("sick-day: profile read failed:", error.message);
    return { ok: false as const, status: 500, error: FAILED };
  }
  if (!data || (data as { is_active?: boolean | null }).is_active === false) {
    return { ok: false as const, status: 404, error: "That person isn't on the staff list." };
  }
  return { ok: true as const };
}

async function leaveOn(admin: ReturnType<typeof createAdminClient>, staffId: string, date: string) {
  const { data, error } = await admin
    .from("staff_leave")
    .select(LEAVE_COLUMNS)
    .eq("staff_id", staffId)
    .lte("start_date", date)
    .gte("end_date", date);
  return { rows: (data as LeaveRow[] | null) ?? [], error };
}

export async function POST(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  const body = await readBody(request);
  const staffId = typeof body.staffId === "string" ? body.staffId.trim() : "";
  if (!staffId) return NextResponse.json({ error: "Pick who is sick." }, { status: 400 });
  const problem = sickDateProblem(body.date, dateKeyInBusinessTZ(new Date()));
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const date = body.date as string;

  const admin = createAdminClient();
  const who = await activeStaff(admin, staffId);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });

  const existing = await leaveOn(admin, staffId, date);
  if (existing.error) {
    if (isLeaveSourceMissing(existing.error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 409 });
    console.error("sick-day: leave read failed:", existing.error.message);
    return NextResponse.json({ error: FAILED }, { status: 500 });
  }
  const sick = existingSickLeave(existing.rows, staffId, date);
  if (sick) return NextResponse.json({ ok: true, leaveId: sick.id, existing: true });
  if (otherFullDayLeave(existing.rows, staffId, date)) {
    return NextResponse.json({ error: "They're already on leave all that day." }, { status: 409 });
  }

  const { data, error } = await admin.from("staff_leave").insert(sickDayRow(staffId, date, guard.userId)).select("id").single();
  if (error || !data) {
    if (isLeaveSourceMissing(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 409 });
    console.error("sick-day: insert failed:", error?.message);
    return NextResponse.json({ error: FAILED }, { status: 500 });
  }
  return NextResponse.json({ ok: true, leaveId: (data as { id: string }).id, existing: false });
}

export async function DELETE(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  const body = await readBody(request);
  const q = request.nextUrl.searchParams;
  const staffId = typeof body.staffId === "string" ? body.staffId.trim() : q.get("staffId")?.trim() ?? "";
  const date = typeof body.date === "string" ? body.date : q.get("date") ?? "";
  const leaveId = typeof body.leaveId === "string" ? body.leaveId : q.get("leaveId") ?? "";
  if (!leaveId && (!staffId || !isRealDateKey(date))) {
    return NextResponse.json({ error: "Say whose sick day to remove, and which day." }, { status: 400 });
  }

  const admin = createAdminClient();
  let rows: LeaveRow[];
  if (leaveId) {
    const { data, error } = await admin.from("staff_leave").select(LEAVE_COLUMNS).eq("id", leaveId).maybeSingle();
    if (error) {
      if (isLeaveSourceMissing(error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 409 });
      console.error("sick-day: leave read failed:", error.message);
      return NextResponse.json({ error: REMOVE_FAILED }, { status: 500 });
    }
    rows = data ? [data as LeaveRow] : [];
  } else {
    const found = await leaveOn(admin, staffId, date);
    if (found.error) {
      if (isLeaveSourceMissing(found.error)) return NextResponse.json({ error: NOT_SWITCHED_ON }, { status: 409 });
      console.error("sick-day: leave read failed:", found.error.message);
      return NextResponse.json({ error: REMOVE_FAILED }, { status: 500 });
    }
    rows = found.rows.filter((r) => r.leave_type === "sick");
  }
  if (rows.length === 0) return NextResponse.json({ error: "There's no sick day to remove there." }, { status: 404 });
  const removable = rows.filter(isRemovableSickDay);
  if (removable.length !== rows.length || removable.length === 0) {
    return NextResponse.json(
      { error: "Only a one-day sick day can be removed from the schedule. Change other leave in Staff → Cost & Leave." },
      { status: 409 },
    );
  }

  const ids = removable.map((r) => r.id).filter((id): id is string => !!id);
  const { error } = await admin
    .from("staff_leave")
    .delete()
    .in("id", ids)
    .eq("leave_type", "sick")
    .is("xero_leave_application_id", null);
  if (error) {
    console.error("sick-day: delete failed:", error.message);
    return NextResponse.json({ error: REMOVE_FAILED }, { status: 500 });
  }
  return NextResponse.json({ ok: true, removed: ids.length });
}
