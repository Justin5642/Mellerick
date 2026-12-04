// Shared bits of the /api/licences routes (0129, a draft until applied). Every read and write runs as
// the CALLER (callerClient) — RLS decides whose licences they reach; the
// service role is used only by the reminders cron.

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LICENCE_BUCKET,
  LICENCE_COLUMNS,
  LICENCE_COLUMNS_WITH_CERT,
  NOT_READY,
  isLicencesNotReady,
  isMissingCertColumn,
  type CertFields,
  type StaffLicence,
} from "./staff-licences";

export function notReadyResponse() {
  return NextResponse.json({ ready: false, error: NOT_READY }, { status: 409 });
}

export type LoadOne =
  | { ok: true; licence: StaffLicence }
  | { ok: false; response: NextResponse };

/** One licence the caller may see (RLS), or a 404 / 409 / 500 answer. */
export async function loadLicence(supabase: SupabaseClient, id: string): Promise<LoadOne> {
  let { data, error } = await supabase.from("staff_licences").select(LICENCE_COLUMNS_WITH_CERT).eq("id", id).maybeSingle();
  // Before 0137 (a draft until applied): no issued_on / issuer.
  if (isMissingCertColumn(error)) ({ data, error } = await supabase.from("staff_licences").select(LICENCE_COLUMNS).eq("id", id).maybeSingle());
  if (error) {
    if (isLicencesNotReady(error)) return { ok: false, response: notReadyResponse() };
    console.error("licences: read failed:", error.message);
    return { ok: false, response: NextResponse.json({ error: "The licence couldn't be loaded." }, { status: 500 }) };
  }
  if (!data) return { ok: false, response: NextResponse.json({ error: "Licence not found." }, { status: 404 }) };
  return { ok: true, licence: data as unknown as StaffLicence };
}

/** Remove a photo file; never throws (a stray file is tidied by nothing worse than its folder). */
export async function removePhoto(supabase: SupabaseClient, path: string | null | undefined): Promise<void> {
  if (!path) return;
  try {
    const { error } = await supabase.storage.from(LICENCE_BUCKET).remove([path]);
    if (error) console.error("licences: photo remove failed:", error.message);
  } catch (err) {
    console.error("licences: photo remove failed:", err instanceof Error ? err.message : "unknown");
  }
}

type WriteResult = { error: { code?: string | null; message?: string | null } | null; data?: unknown };

/**
 * A licence write with 0137's issue date and issuer (a draft until applied);
 * on a database without them, the same write again without — the rest saves.
 */
export async function writeWithCert<T extends WriteResult>(cert: CertFields, run: (extra: Partial<CertFields>) => PromiseLike<T>): Promise<T> {
  const first = await run(cert);
  if (!isMissingCertColumn(first.error)) return first;
  return run({});
}
