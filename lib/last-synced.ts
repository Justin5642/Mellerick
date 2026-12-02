// "Last synced …" next to data that comes from Google Calendar or Xero (UX
// audit, Dec 2026), so the office can tell a stale copy from a quiet day.
//
// Read as the CALLER from columns that already exist and are already granted:
//   google_tokens.calendar_last_synced_at  (0007; select granted in 0075)
//   xero_tokens.xero_invoice_last_synced_at (0018; select granted in 0075)
//   xero_sync_state.last_run_at             (0105; office/admin by RLS)
// No access is widened: a caller RLS refuses simply gets null, and nothing is
// shown. Never throws.

import type { SupabaseClient } from "@supabase/supabase-js";
import { BUSINESS_TIME_ZONE, dateKeyInBusinessTZ } from "@/lib/date";

type Db = Pick<SupabaseClient, "from">;

async function latest(read: () => PromiseLike<{ data: unknown; error: unknown }>, column: string): Promise<string | null> {
  try {
    const { data, error } = await read();
    if (error || !Array.isArray(data)) return null;
    const stamps = data.map((r) => (r as Record<string, unknown>)[column]).filter((v): v is string => typeof v === "string" && !!v);
    return stamps.sort().pop() ?? null;
  } catch {
    return null;
  }
}

/** When the Google Calendar poll last ran. */
export function loadCalendarLastSynced(db: Db): Promise<string | null> {
  return latest(() => db.from("google_tokens").select("calendar_last_synced_at"), "calendar_last_synced_at");
}

/** When invoice payments were last pulled back from Xero. */
export function loadXeroPaymentsLastSynced(db: Db): Promise<string | null> {
  return latest(() => db.from("xero_tokens").select("xero_invoice_last_synced_at"), "xero_invoice_last_synced_at");
}

/** When the Xero bills/invoices mirror (0105) last ran. */
export function loadXeroMirrorLastSynced(db: Db): Promise<string | null> {
  return latest(() => db.from("xero_sync_state").select("last_run_at").eq("entity", "invoices"), "last_run_at");
}

/** "Last synced today 3:15 pm" / "Last synced Mon 30 Nov, 3:15 pm" (Melbourne). */
export function lastSyncedLabel(iso: string | null, now: Date = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: BUSINESS_TIME_ZONE });
  if (dateKeyInBusinessTZ(at) === dateKeyInBusinessTZ(now)) return `Last synced today ${time}`;
  const part = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-AU", { ...o, timeZone: BUSINESS_TIME_ZONE });
  const day = `${part({ weekday: "short" })} ${part({ day: "numeric" })} ${part({ month: "short" })}`;
  return `Last synced ${day}, ${time}`;
}
