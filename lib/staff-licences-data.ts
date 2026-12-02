// Reads and writes for the licences cron (0129, a draft until applied). SERVICE ROLE — only call
// after requireCronSecret. Named columns only.

import type { createAdminClient } from "./supabase/admin";
import { fetchAllRows } from "./fetch-all-rows";
import { LICENCE_BUCKET, isLicencesNotReady, type LicenceType } from "./staff-licences";

type Admin = ReturnType<typeof createAdminClient>;

export interface CronLicence {
  id: string;
  staff_id: string;
  licence_type: LicenceType;
  custom_name: string | null;
  expiry_date: string | null;
  photo_path: string | null;
  verified_at: string | null;
  reminder_days_sent: number | null;
  reminder_expiry: string | null;
}

export interface CronStaff {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
  is_active: boolean | null;
}

export class LicencesNotReady extends Error {}

export async function loadAllLicences(admin: Admin): Promise<CronLicence[]> {
  const res = await fetchAllRows<CronLicence>(() =>
    admin
      .from("staff_licences")
      .select("id, staff_id, licence_type, custom_name, expiry_date, photo_path, verified_at, reminder_days_sent, reminder_expiry")
      .order("id") as never,
  );
  if (!res.ok) {
    if (isLicencesNotReady({ code: res.code })) throw new LicencesNotReady();
    throw new Error(`staff_licences: ${res.error}`);
  }
  return res.rows;
}

export async function loadStaff(admin: Admin): Promise<CronStaff[]> {
  const { data, error } = await admin.from("profiles").select("id, full_name, email, role, is_active");
  if (error) throw new Error(`profiles: ${error.message}`);
  return (data ?? []) as CronStaff[];
}

export async function loadDepartures(admin: Admin): Promise<{ staff_id: string; left_at: string }[]> {
  const { data, error } = await admin.from("staff_departures").select("staff_id, left_at");
  if (error) {
    if (isLicencesNotReady(error)) return [];
    throw new Error(`staff_departures: ${error.message}`);
  }
  return (data ?? []) as { staff_id: string; left_at: string }[];
}

export async function recordReminder(admin: Admin, id: string, days: number, expiry: string): Promise<void> {
  const { error } = await admin.from("staff_licences").update({ reminder_days_sent: days, reminder_expiry: expiry }).eq("id", id);
  if (error) throw new Error(`staff_licences reminder: ${error.message}`);
}

/**
 * Delete a leaver's licences and every file in their folder. Files first
 * (listed by folder, so an orphaned old photo goes too), then the rows.
 * Returns the number of licences deleted.
 */
export async function purgeLeaver(admin: Admin, staffId: string, knownPaths: string[]): Promise<number> {
  const paths = new Set(knownPaths.filter(Boolean));
  const bucket = admin.storage.from(LICENCE_BUCKET);
  const { data: folders } = await bucket.list(staffId, { limit: 1000 });
  for (const folder of folders ?? []) {
    const { data: files } = await bucket.list(`${staffId}/${folder.name}`, { limit: 1000 });
    for (const f of files ?? []) paths.add(`${staffId}/${folder.name}/${f.name}`);
  }
  if (paths.size > 0) {
    const { error } = await bucket.remove([...paths]);
    if (error) throw new Error(`storage remove: ${error.message}`);
  }
  const { data, error } = await admin.from("staff_licences").delete().eq("staff_id", staffId).select("id");
  if (error) throw new Error(`staff_licences delete: ${error.message}`);
  return data?.length ?? 0;
}
