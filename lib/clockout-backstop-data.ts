// Reads for the clock-out backstop (lib/clockout-backstop.ts). SERVICE ROLE —
// only call after requireCronSecret. Named columns only: never `*` on
// time_entries (rate_override is money), never staff_leave.notes.

import type { createAdminClient } from "./supabase/admin";
import { businessDayRange } from "./scheduling";
import { shiftDateKey } from "./date";
import { fetchAllRows } from "./fetch-all-rows";
import { isLeaveSourceMissing, type ScheduleLeave } from "./staff-leave";
import {
  BACKSTOP_ENTRY_COLUMNS,
  backstopFromKey,
  unfixedSignOuts,
  type BackstopEntry,
  type BackstopJob,
  type BackstopStaff,
  type UnfixedSignOut,
} from "./clockout-backstop";

type Admin = ReturnType<typeof createAdminClient>;

const CHUNK = 100;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function isMissingColumn(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

async function loadStaff(admin: Admin, ids: string[]): Promise<BackstopStaff[]> {
  const out: BackstopStaff[] = [];
  for (const part of chunks(ids)) {
    let res = await admin.from("profiles").select("id, full_name, role, is_active, auto_clock").in("id", part);
    // auto_clock is 0082's; a database without it reads every person "by role".
    if (res.error && isMissingColumn(res.error)) res = (await admin.from("profiles").select("id, full_name, role, is_active").in("id", part)) as typeof res;
    if (res.error) throw new Error(`profiles: ${res.error.message}`);
    out.push(...((res.data ?? []) as BackstopStaff[]));
  }
  return out;
}

async function loadJobs(admin: Admin, ids: string[]): Promise<BackstopJob[]> {
  const out: BackstopJob[] = [];
  for (const part of chunks(ids)) {
    const { data, error } = await admin.from("jobs").select("id, job_number, title").in("id", part);
    if (error) throw new Error(`jobs: ${error.message}`);
    out.push(...((data ?? []) as BackstopJob[]));
  }
  return out;
}

/** Leave overlapping the looked-at days. A missing table/column = no leave (never stops the run). */
async function loadLeave(admin: Admin, staffIds: string[], fromKey: string, toKey: string): Promise<ScheduleLeave[]> {
  const out: ScheduleLeave[] = [];
  for (const part of chunks(staffIds)) {
    const base = () => admin.from("staff_leave");
    let res = await base()
      .select("staff_id, start_date, end_date, hours, start_time, end_time, leave_type")
      .in("staff_id", part)
      .lte("start_date", toKey)
      .gte("end_date", fromKey);
    if (res.error && isMissingColumn(res.error)) {
      res = (await base().select("staff_id, start_date, end_date, hours, leave_type").in("staff_id", part).lte("start_date", toKey).gte("end_date", fromKey)) as typeof res;
    }
    if (res.error) {
      if (isLeaveSourceMissing(res.error)) return [];
      throw new Error(`staff_leave: ${res.error.message}`);
    }
    for (const r of (res.data ?? []) as Partial<ScheduleLeave>[]) {
      out.push({
        id: null,
        staff_id: String(r.staff_id),
        start_date: String(r.start_date),
        end_date: String(r.end_date),
        hours: r.hours ?? null,
        start_time: r.start_time ?? null,
        end_time: r.end_time ?? null,
        leave_type: r.leave_type ?? null,
      });
    }
  }
  return out;
}

/** Every unfixed sign-out from before `todayKey` (Melbourne), oldest first. */
export async function loadUnfixedSignOuts(admin: Admin, todayKey: string): Promise<UnfixedSignOut[]> {
  const fromKey = backstopFromKey(todayKey);
  const { dayStartIso: fromIso } = businessDayRange(fromKey);
  const { dayStartIso: todayIso } = businessDayRange(todayKey);

  const entries = await fetchAllRows<BackstopEntry>(
    (count) =>
      admin
        .from("time_entries")
        .select(BACKSTOP_ENTRY_COLUMNS, count)
        .is("clock_out", null)
        .eq("entry_type", "work")
        .gte("clock_in", fromIso)
        .lt("clock_in", todayIso)
        .order("clock_in")
        .order("id") as never
  );
  if (!entries.ok) throw new Error(`time_entries: ${entries.error}`);
  if (entries.rows.length === 0) return [];

  const staffIds = [...new Set(entries.rows.map((e) => e.staff_id))];
  const jobIds = [...new Set(entries.rows.map((e) => e.job_id))];
  const [staff, jobs, leave] = await Promise.all([
    loadStaff(admin, staffIds),
    loadJobs(admin, jobIds),
    loadLeave(admin, staffIds, fromKey, shiftDateKey(todayKey, -1)),
  ]);
  return unfixedSignOuts({ entries: entries.rows, staff, jobs, leave, todayKey });
}

/** Emails of active admins — the 7 am email's recipients (Justin: admins only). */
export async function loadAdminEmails(admin: Admin): Promise<string[]> {
  const { data, error } = await admin.from("profiles").select("email").eq("role", "admin").eq("is_active", true);
  if (error) throw new Error(`profiles: ${error.message}`);
  return [...new Set(((data ?? []) as { email: string | null }[]).map((r) => r.email?.trim()).filter((e): e is string => !!e && e.includes("@")))];
}
