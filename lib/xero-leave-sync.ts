// Xero Payroll leave → staff_leave, so leave and RDOs approved in
// Xero show on the schedule (Justin, 15 Dec 2026: "leave dates & RDOs aren't
// showing in the schedule view"). Before this, leave only reached the app when
// an admin pressed Staff → Import from Xero.
//
// Runs when the office presses "Sync leave from Xero" on the Schedule page
// (POST /api/xero/sync-leave; no timer since 17 Dec 2026), with the service role
// after the role check. Leave only:
// pay rates and balances stay on demand (the Import from Xero page).
//
//   new in Xero              → added (unless the same leave was typed in by hand)
//   changed in Xero          → dates / hours / type updated
//   cancelled or deleted     → removed, for leave that hasn't finished yet
//
// Only people the app can pair with a Xero employee (an earlier link, then
// email, then exact name — the import's own matching) are touched.

import type { SupabaseClient } from "@supabase/supabase-js";
import { matchStaff, type ImportedLeave, type XeroEmployee } from "@/lib/xero-payroll";
import { enteredByHand, fetchLeaveOnly, insertXeroLeave, isMissingUnpaidColumn, xeroLeaveRow } from "@/lib/xero-payroll-import";
import { shiftDateKey } from "@/lib/date";

/** How far back the sync looks: the schedule board shows 60 days back. */
export const SYNC_DAYS_BACK = 60;

export interface ExistingLeaveRow {
  id: string;
  staff_id: string;
  leave_type: string;
  start_date: string;
  end_date: string | null;
  hours: number | string;
  xero_leave_application_id: string | null;
  /** Absent before 0141 (a draft, not applied yet). */
  unpaid?: boolean | null;
}

export interface LeaveSyncPlan {
  inserts: { staffId: string; leave: ImportedLeave }[];
  updates: { id: string; staffId: string; leave: ImportedLeave }[];
  deletes: string[];
}

const sameHours = (a: number | string, b: number) => Math.abs(Number(a) - b) < 0.005;

/**
 * What to change so the app's Xero-imported leave matches Xero.
 * `complete` false (Xero had more pages than were read) → nothing is deleted.
 */
export function planLeaveSync(input: {
  xeroLeave: ImportedLeave[];
  staffByEmployee: Map<string, string>;
  rows: ExistingLeaveRow[];
  today: string;
  complete: boolean;
}): LeaveSyncPlan {
  const { xeroLeave, staffByEmployee, rows, today, complete } = input;
  const byApp = new Map(rows.filter((r) => r.xero_leave_application_id).map((r) => [r.xero_leave_application_id!, r]));
  const handEntered = rows
    .filter((r) => !r.xero_leave_application_id)
    .map((r) => ({ staffId: r.staff_id, leaveType: r.leave_type, start: r.start_date, end: r.end_date ?? r.start_date }));
  const plan: LeaveSyncPlan = { inserts: [], updates: [], deletes: [] };

  for (const leave of xeroLeave) {
    const staffId = staffByEmployee.get(leave.xeroEmployeeId);
    if (!staffId) continue;
    const row = byApp.get(leave.xeroLeaveApplicationId);
    if (row) {
      const changed =
        row.staff_id !== staffId ||
        row.leave_type !== leave.leaveType ||
        row.start_date !== leave.start ||
        (row.end_date ?? row.start_date) !== leave.end ||
        !sameHours(row.hours, leave.hours) ||
        ("unpaid" in row && !!row.unpaid !== leave.unpaid);
      if (changed) plan.updates.push({ id: row.id, staffId, leave });
    } else if (!enteredByHand(leave, staffId, handEntered)) {
      plan.inserts.push({ staffId, leave });
    }
  }

  if (complete) {
    const inXero = new Set(xeroLeave.map((l) => l.xeroLeaveApplicationId));
    const synced = new Set(staffByEmployee.values());
    for (const r of rows) {
      if (!r.xero_leave_application_id || inXero.has(r.xero_leave_application_id)) continue;
      if (!synced.has(r.staff_id)) continue;
      if ((r.end_date ?? r.start_date) < today) continue; // finished leave stays as it was
      plan.deletes.push(r.id);
    }
  }
  return plan;
}

export interface LeaveSyncResult {
  people: number;
  added: number;
  updated: number;
  removed: number;
  /** Unpaid leave left out because 0141 isn't applied yet. */
  skippedUnpaid: number;
}

const LEAVE_COLUMNS = "id, staff_id, leave_type, start_date, end_date, hours, xero_leave_application_id";

async function readRows(db: SupabaseClient, since: string, withUnpaid: boolean): Promise<{ rows: ExistingLeaveRow[]; error: any }> {
  const rows: ExistingLeaveRow[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await db
      .from("staff_leave")
      .select(withUnpaid ? `${LEAVE_COLUMNS}, unpaid` : LEAVE_COLUMNS)
      .gte("end_date", since)
      .order("id")
      .range(from, from + 999);
    if (res.error) return { rows: [], error: res.error };
    rows.push(...((res.data ?? []) as unknown as ExistingLeaveRow[]));
    if ((res.data ?? []).length < 1000) return { rows, error: null };
  }
}

export async function syncLeaveFromXero(db: SupabaseClient, today: string): Promise<LeaveSyncResult> {
  const since = shiftDateKey(today, -SYNC_DAYS_BACK);
  const snap = await fetchLeaveOnly(since, today);

  const [profilesRes, costRes] = await Promise.all([
    db.from("profiles").select("id, full_name, email").eq("is_active", true),
    db.from("staff_cost_profiles").select("staff_id, xero_employee_id"),
  ]);
  if (profilesRes.error) throw new Error(`Couldn't read staff (${profilesRes.error.message}).`);
  if (costRes.error) throw new Error(`Couldn't read staff cost profiles (${costRes.error.message}).`);
  const linkByStaff = new Map(((costRes.data ?? []) as any[]).map((c) => [c.staff_id as string, (c.xero_employee_id ?? null) as string | null]));
  const staff = ((profilesRes.data ?? []) as any[]).map((p) => ({
    id: p.id as string,
    full_name: p.full_name as string | null,
    email: p.email as string | null,
    xero_employee_id: linkByStaff.get(p.id) ?? null,
  }));
  const { matches } = matchStaff(snap.employees as XeroEmployee[], staff);
  const staffByEmployee = new Map(matches.map((m) => [m.employee.employeeID!, m.staff.id]));

  let hasUnpaid = true;
  let read = await readRows(db, since, true);
  if (isMissingUnpaidColumn(read.error)) {
    hasUnpaid = false;
    read = await readRows(db, since, false);
  }
  if (read.error) throw new Error(`Couldn't read staff leave (${read.error.message}).`);
  const rows = read.rows;

  // A Xero leave already imported but whose row now ends before the window
  // (dates edited in the app) must not be inserted a second time.
  const inWindow = new Set(rows.map((r) => r.xero_leave_application_id).filter(Boolean));
  const known = new Set(inWindow);
  const unknownIds = snap.leave.map((l) => l.xeroLeaveApplicationId).filter((id) => !known.has(id));
  for (let i = 0; i < unknownIds.length; i += 100) {
    const res = await db.from("staff_leave").select("xero_leave_application_id").in("xero_leave_application_id", unknownIds.slice(i, i + 100));
    if (res.error) throw new Error(`Couldn't read staff leave (${res.error.message}).`);
    for (const r of (res.data ?? []) as any[]) known.add(r.xero_leave_application_id);
  }
  const xeroLeave = snap.leave.filter((l) => inWindow.has(l.xeroLeaveApplicationId) || !known.has(l.xeroLeaveApplicationId));

  const plan = planLeaveSync({ xeroLeave, staffByEmployee, rows, today, complete: snap.complete });
  const result: LeaveSyncResult = { people: staffByEmployee.size, added: 0, updated: 0, removed: 0, skippedUnpaid: 0 };

  const ins = await insertXeroLeave(
    db,
    plan.inserts.map((i) => xeroLeaveRow(i.leave, i.staffId, null))
  );
  if (ins.error) throw new Error(`Couldn't add leave (${ins.error.message}).`);
  result.added = ins.count ?? 0;
  result.skippedUnpaid += ins.skippedUnpaid;

  for (const u of plan.updates) {
    if (!hasUnpaid && u.leave.unpaid) {
      result.skippedUnpaid++;
      continue;
    }
    const { created_by: _c, xero_leave_application_id: _x, unpaid, ...patch } = xeroLeaveRow(u.leave, u.staffId, null);
    const { error } = await db
      .from("staff_leave")
      .update(hasUnpaid ? { ...patch, unpaid } : patch)
      .eq("id", u.id);
    if (error) throw new Error(`Couldn't update leave (${error.message}).`);
    result.updated++;
  }

  if (plan.deletes.length) {
    const { error, count } = await db.from("staff_leave").delete({ count: "exact" }).in("id", plan.deletes);
    if (error) throw new Error(`Couldn't remove cancelled leave (${error.message}).`);
    result.removed = count ?? plan.deletes.length;
  }
  return result;
}

