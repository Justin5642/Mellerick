// Counts beside office/admin sidebar items (UX review, Dec 2026): what's
// waiting on the office. COUNTS ONLY — no amount, no row — read as the caller
// (RLS) through GET /api/nav-badges. A count whose read fails is null and no
// badge is drawn; nothing is shown to technicians (the route refuses them).
//
//   /dashboard/approvals  jobs completed and awaiting approval + variations
//                         pending approval (the Approvals page's two lists)
//                         + extra work waiting on the office (OK requests and
//                         entries not yet decided, 0144 — a draft; 0 before it)
//   /dashboard/invoices   invoices with status "overdue" (the dashboard's card)
//   /dashboard/backflow   active devices overdue or due within the due-soon
//                         window (lib/backflow.ts — the dashboard's rule)

import type { SupabaseClient } from "@supabase/supabase-js";
import { computeNextDueDate, getDueStatus } from "./backflow";
import { countExtraWorkWaiting } from "./extra-work-office";

export type NavBadges = Partial<Record<"/dashboard/approvals" | "/dashboard/invoices" | "/dashboard/backflow", number | null>>;

type Count = { count: number | null; error: unknown };

/** "9+" past nine, nothing for 0 or unknown. */
export function badgeText(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return n > 9 ? "9+" : String(n);
}

/** Devices due: each device's latest PASS (as the dashboard reads it). */
export function backflowDueCount(devices: readonly { test_frequency_months: unknown; backflow_tests?: { test_date: string | null }[] | null }[], now = new Date()): number {
  void now;
  return devices.filter((d) => {
    const lastPass = (d.backflow_tests ?? [])[0];
    const status = getDueStatus(computeNextDueDate(lastPass?.test_date ?? null, Number(d.test_frequency_months)));
    return status === "overdue" || status === "due_soon";
  }).length;
}

export async function loadNavBadges(db: SupabaseClient): Promise<NavBadges> {
  const ok = (r: Count) => (r.error ? null : r.count ?? 0);
  const [jobs, variations, overdue, devices, extraWork] = await Promise.all([
    db.from("jobs").select("id", { count: "exact", head: true }).eq("status", "completed").eq("admin_status", "pending") as unknown as Promise<Count>,
    db.from("job_variations").select("id", { count: "exact", head: true }).eq("status", "pending_approval") as unknown as Promise<Count>,
    db.from("invoices").select("id", { count: "exact", head: true }).eq("status", "overdue") as unknown as Promise<Count>,
    db
      .from("backflow_devices")
      .select("id, test_frequency_months, backflow_tests(test_date)")
      .eq("is_active", true)
      .eq("backflow_tests.result", "pass")
      .order("test_date", { referencedTable: "backflow_tests", ascending: false })
      .limit(1, { referencedTable: "backflow_tests" }) as unknown as Promise<{ data: { test_frequency_months: unknown; backflow_tests: { test_date: string | null }[] }[] | null; error: unknown }>,
    countExtraWorkWaiting(db),
  ]);
  const j = ok(jobs);
  const v = ok(variations);
  return {
    "/dashboard/approvals": j === null || v === null ? null : j + v + (extraWork ?? 0),
    "/dashboard/invoices": ok(overdue),
    "/dashboard/backflow": devices.error ? null : backflowDueCount(devices.data ?? []),
  };
}
