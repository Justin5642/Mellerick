// Reads everything the overhead calculator needs and builds the cost model
// (lib/overhead.ts). Server-only: called from the /dashboard/overhead pages
// and the /api/overhead routes, always with the CALLER's client — every table
// here is admin-only by RLS (staff_cost_profiles 0014; overhead_items,
// cost_settings, cost_rate_snapshots 0142, a draft, not applied yet).
//
// Productive hours = work time booked to jobs over the last 12 months
// (time_entries, entry_type 'work'; travel is not productive). Every time
// entry sits on a job — there are no yard/admin/stores codes today — so if
// such codes are added, exclude them here.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { attachEffectiveRates, EFFECTIVE_RATE_COLUMNS } from "@/lib/fleet-rates";
import { costPerHourOf } from "@/lib/fleet-costs";
import {
  computeCostModel,
  isOverheadMissing,
  settingsFromRow,
  snapshotChanged,
  snapshotOf,
  type CostModel,
  type EmployeeCostInputs,
  type OverheadItem,
  type TimesheetWindow,
  type SnapshotRow,
} from "@/lib/overhead";

const DAY = 86_400_000;

export const STAFF_SHEET_SELECT =
  "staff_id, hourly_rate, workers_comp_rate, annual_fixed_oncosts, target_hours_per_week, trade_level, charge_out_rate, " +
  "pay_basis, annual_salary, workers_comp_class, tools_annual, vehicle_annual, phone_annual, training_annual, " +
  "productive_hours_override, billable";

export type CostModelResult =
  | {
      ready: true;
      model: CostModel;
      names: Map<string, string>;
      /** The inputs the model was built from (for the cost sheet's live preview). */
      employees: EmployeeCostInputs[];
      productiveHours: Record<string, number>;
      timesheetWindow: TimesheetWindow | null;
      companyRate: number | null;
      /** Active staff with no staff_cost_profiles row yet. */
      staffWithoutSheet: { id: string; name: string; role: string }[];
    }
  | { ready: false; reason: "not_applied" }
  | { ready: false; reason: "error"; error: string };

type ProfileRow = { id: string; full_name: string | null; role: string | null; is_active: boolean | null };

/** Work hours per person over the rolling 12 months, and how much history exists. */
export async function loadProductiveHours(
  db: SupabaseClient,
  now = new Date()
): Promise<{ byStaff: Map<string, number>; window: TimesheetWindow | null }> {
  const cutoff = new Date(now.getTime() - 365 * DAY);
  const [rows, first] = await Promise.all([
    fetchAllRows<{ staff_id: string; hours: number | null }>((c) =>
      db.from("time_entries").select("staff_id, hours", c).eq("entry_type", "work").gte("clock_in", cutoff.toISOString())
        .not("hours", "is", null).order("id") as never
    ),
    db.from("time_entries").select("clock_in").eq("entry_type", "work").not("clock_in", "is", null)
      .order("clock_in", { ascending: true }).limit(1).maybeSingle(),
  ]);
  if (!rows.ok) throw new Error(`time entries: ${rows.error}`);
  if (first.error) throw new Error(`first time entry: ${first.error.message}`);
  const byStaff = new Map<string, number>();
  for (const r of rows.rows) byStaff.set(r.staff_id, (byStaff.get(r.staff_id) ?? 0) + (Number(r.hours) || 0));
  const earliest = first.data?.clock_in ? new Date(first.data.clock_in as string) : null;
  if (!earliest) return { byStaff, window: null };
  return {
    byStaff,
    window: {
      fullYear: earliest.getTime() <= cutoff.getTime(),
      daysCovered: Math.min(365, Math.max(1, Math.round((now.getTime() - Math.max(earliest.getTime(), cutoff.getTime())) / DAY))),
    },
  };
}

export async function loadCostModel(db: SupabaseClient, now = new Date()): Promise<CostModelResult> {
  try {
    const [itemsRes, settingsRes, sheetsRes, profilesRes, configRes, equipmentRes] = await Promise.all([
      db.from("overhead_items").select("id, category, name, annual_amount, notes, active, sort_order").order("sort_order"),
      db.from("cost_settings").select("*").eq("id", true).maybeSingle(),
      db.from("staff_cost_profiles").select(STAFF_SHEET_SELECT),
      fetchAllRows<ProfileRow>((c) => db.from("profiles").select("id, full_name, role, is_active", c).order("id") as never),
      db.from("billing_rate_config").select("qualified_base_rate").eq("id", true).maybeSingle(),
      db.from("equipment").select(EFFECTIVE_RATE_COLUMNS).eq("is_active", true).not("assigned_to", "is", null),
    ]);
    for (const r of [itemsRes, settingsRes, sheetsRes]) {
      if (r.error && isOverheadMissing(r.error.code)) return { ready: false, reason: "not_applied" };
      if (r.error) throw new Error(r.error.message);
    }
    if (!profilesRes.ok) throw new Error(profilesRes.error);
    if (configRes.error) throw new Error(configRes.error.message);
    if (equipmentRes.error) throw new Error(equipmentRes.error.message);

    const equipment = await attachEffectiveRates(db, (equipmentRes.data ?? []) as never[]);
    const vehiclePerHour = new Map<string, number>();
    for (const eq of equipment as { assigned_to: string | null }[]) {
      if (!eq.assigned_to) continue;
      vehiclePerHour.set(eq.assigned_to, (vehiclePerHour.get(eq.assigned_to) ?? 0) + costPerHourOf(eq as never));
    }

    const profiles = new Map(profilesRes.rows.map((p) => [p.id, p]));
    const names = new Map(profilesRes.rows.map((p) => [p.id, p.full_name ?? "Unknown"]));
    const sheetRows = (sheetsRes.data ?? []) as unknown as Record<string, unknown>[];
    const withSheet = new Set(sheetRows.map((r) => String(r.staff_id)));

    const employees: EmployeeCostInputs[] = sheetRows
      .filter((r) => profiles.get(String(r.staff_id))?.is_active !== false)
      .map((r) => {
        const p = profiles.get(String(r.staff_id));
        const weekly = Number(r.target_hours_per_week) || 0;
        return {
          staff_id: String(r.staff_id),
          name: p?.full_name ?? "Unknown",
          role: p?.role ?? null,
          trade_level: (r.trade_level as string | null) ?? null,
          pay_basis: r.pay_basis === "salary" ? ("salary" as const) : ("hourly" as const),
          hourly_rate: Number(r.hourly_rate) || 0,
          annual_salary: r.annual_salary === null || r.annual_salary === undefined ? null : Number(r.annual_salary),
          target_hours_per_week: weekly,
          workers_comp_rate: Number(r.workers_comp_rate) || 0,
          workers_comp_class: (r.workers_comp_class as string | null) ?? null,
          tools_annual: nullableNum(r.tools_annual),
          vehicle_annual: nullableNum(r.vehicle_annual),
          phone_annual: nullableNum(r.phone_annual),
          training_annual: nullableNum(r.training_annual),
          other_annual: Number(r.annual_fixed_oncosts) || 0,
          productive_hours_override: nullableNum(r.productive_hours_override),
          billable: typeof r.billable === "boolean" ? r.billable : null,
          charge_out_rate: nullableNum(r.charge_out_rate),
          fleetVehicleAnnual: (vehiclePerHour.get(String(r.staff_id)) ?? 0) * weekly * 52,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const { byStaff, window } = await loadProductiveHours(db, now);
    const companyRate = nullableNum((configRes.data as { qualified_base_rate?: unknown } | null)?.qualified_base_rate);
    const model = computeCostModel({
      items: ((itemsRes.data ?? []) as Record<string, unknown>[]).map(itemFromRow),
      settings: settingsFromRow(settingsRes.data as Record<string, unknown> | null),
      employees,
      productiveHours: byStaff,
      timesheetWindow: window,
      companyRate,
    });
    const staffWithoutSheet = profilesRes.rows
      .filter((p) => p.is_active !== false && !withSheet.has(p.id))
      .map((p) => ({ id: p.id, name: p.full_name ?? "Unknown", role: p.role ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      ready: true,
      model,
      names,
      employees,
      productiveHours: Object.fromEntries(byStaff),
      timesheetWindow: window,
      companyRate,
      staffWithoutSheet,
    };
  } catch (err) {
    return { ready: false, reason: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

export function itemFromRow(r: Record<string, unknown>): OverheadItem {
  return {
    id: String(r.id),
    category: String(r.category ?? ""),
    name: String(r.name ?? ""),
    annual_amount: Number(r.annual_amount) || 0,
    notes: (r.notes as string | null) ?? null,
    active: r.active !== false,
    sort_order: Number(r.sort_order) || 0,
  };
}

function nullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Records a dated snapshot of the rates if they changed since the latest one.
 * Called after every overhead/wage write. Never throws: a failed snapshot must
 * not fail the save that triggered it — it returns what happened instead.
 */
export async function recordSnapshot(db: SupabaseClient, userId: string, reason: string): Promise<"saved" | "unchanged" | "failed"> {
  try {
    const res = await loadCostModel(db);
    if (!res.ready) return "failed";
    const next = snapshotOf(res.model);
    const { data: latest, error: readErr } = await db
      .from("cost_rate_snapshots").select("taken_at, overhead_total, overhead_rate, detail")
      .order("taken_at", { ascending: false }).limit(1).maybeSingle();
    if (readErr) return "failed";
    if (!snapshotChanged(latest as SnapshotRow | null, next)) return "unchanged";
    const { error } = await db.from("cost_rate_snapshots").insert({ ...next, taken_by: userId, reason: reason.slice(0, 200) });
    return error ? "failed" : "saved";
  } catch {
    return "failed";
  }
}
