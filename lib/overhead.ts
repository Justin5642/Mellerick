// Overhead calculator (Justin, 18 Dec 2026 — "Overhead calculator build spec").
// Pure math, no I/O: every screen under /dashboard/overhead, the quote check
// and the rate snapshots compute from these functions, so they cannot drift.
//
//   Overhead rate        = total annual overhead (sum of active line items)
//                          ÷ total productive hours of all billable staff
//   Loaded cost per hour = employee annual wage cost ÷ employee productive
//                          hours + overhead rate      (the break-even rate)
//   Margin per hour      = sell rate − loaded cost
//
// Tables: overhead_items, cost_settings, cost_rate_snapshots and the extra
// staff_cost_profiles columns all come from 0142 (a draft, not applied yet).
//
// Leave is NOT added on top of a full year's pay. Paid hours (38 × 52 by
// default) already include leave, so the build-up splits the same ordinary
// wages into "time at work", annual leave, personal leave and public holidays;
// only leave loading, LSL accrual and the on-costs are extra money. Leave
// does lower productive hours, which is where it really costs.

export const STANDARD_PAID_HOURS = 38 * 52; // the year the leave-hour settings are written for

export interface OverheadItem {
  id: string;
  category: string;
  name: string;
  annual_amount: number;
  notes: string | null;
  active: boolean;
  sort_order: number;
}

export interface WorkersCompClass {
  key: string;
  name: string;
  rate: number; // % of wages
}

export interface CostSettings {
  super_rate: number;
  payroll_tax_rate: number;
  leave_loading_rate: number;
  annual_leave_hours: number;
  personal_leave_hours: number;
  public_holiday_hours: number;
  lsl_accrual_rate: number;
  default_billable_ratio: number;
  target_billable_ratio: number;
  margin_floor_pct: number;
  workers_comp_classes: WorkersCompClass[];
}

export const DEFAULT_COST_SETTINGS: CostSettings = {
  super_rate: 12,
  payroll_tax_rate: 0,
  leave_loading_rate: 17.5,
  annual_leave_hours: 152,
  personal_leave_hours: 76,
  public_holiday_hours: 83.6,
  lsl_accrual_rate: 1.67,
  default_billable_ratio: 65,
  target_billable_ratio: 75,
  margin_floor_pct: 15,
  workers_comp_classes: [
    { key: "plumber", name: "Plumbing", rate: 4.5 },
    { key: "apprentice", name: "Apprentice plumber", rate: 4.5 },
  ],
};

/** One staff_cost_profiles row, as the calculator needs it. */
export interface EmployeeCostInputs {
  staff_id: string;
  name: string;
  role: string | null;
  trade_level: string | null;
  pay_basis: "hourly" | "salary";
  hourly_rate: number;
  annual_salary: number | null;
  target_hours_per_week: number;
  /** The person's own rate, used when they have no workers comp class. */
  workers_comp_rate: number;
  workers_comp_class: string | null;
  tools_annual: number | null;
  /** null = use the assigned Fleet vehicle (fleetVehicleAnnual). */
  vehicle_annual: number | null;
  phone_annual: number | null;
  training_annual: number | null;
  /** annual_fixed_oncosts — anything not itemised above. */
  other_annual: number;
  productive_hours_override: number | null;
  billable: boolean | null;
  /** Sell rate: the person's charge_out_rate. */
  charge_out_rate: number | null;
  /** Annual cost of Fleet vehicles assigned to them (derived, not stored). */
  fleetVehicleAnnual: number;
}

/** How much timesheet history the rolling 12-month window has. */
export interface TimesheetWindow {
  /** True once the timesheets cover a full 12 months. */
  fullYear: boolean;
  /** Days of timesheet history in the window (≤ 365). */
  daysCovered: number;
}

/** Productive (job) hours from timesheets, rolling 12 months. */
export interface ProductiveSource extends TimesheetWindow {
  /** Work hours booked to jobs in the window. */
  hours: number;
}

export type ProductiveBasis = "override" | "timesheets" | "estimate";

export interface EmployeeSheet {
  staff_id: string;
  name: string;
  trade_level: string | null;
  billable: boolean;
  hourlyRate: number;
  paidHours: number;
  // The build-up, all annual $
  wagesAtWork: number;
  annualLeave: number;
  leaveLoading: number;
  personalLeave: number;
  publicHolidays: number;
  lslAccrual: number;
  superannuation: number;
  workersComp: number;
  workersCompRate: number;
  workersCompClassName: string | null;
  payrollTax: number;
  tools: number;
  vehicle: number;
  vehicleFromFleet: boolean;
  phone: number;
  training: number;
  other: number;
  totalWageCost: number;
  // Hours
  productiveHours: number;
  productiveBasis: ProductiveBasis;
  billableRatio: number | null; // % productive ÷ paid
  /** What the timesheets show so far, as a % of paid hours over the same days (null without data). */
  measuredRatio: number | null;
  // Rates
  wageCostPerHour: number | null;
  overheadRate: number | null;
  loadedCostPerHour: number | null;
  sellRate: number | null;
  sellRateIsCompany: boolean;
  marginPerHour: number | null;
  marginPct: number | null;
  /** Margin per hour × productive hours: what the person adds above break-even in a year. */
  annualMargin: number | null;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Technicians earn on jobs unless told otherwise; office and admin don't. */
export function isBillable(e: Pick<EmployeeCostInputs, "billable" | "role">): boolean {
  if (e.billable !== null && e.billable !== undefined) return e.billable;
  return e.role === "technician";
}

export function paidHoursOf(e: Pick<EmployeeCostInputs, "target_hours_per_week">): number {
  return num(e.target_hours_per_week) * 52;
}

export function hourlyRateOf(e: Pick<EmployeeCostInputs, "pay_basis" | "hourly_rate" | "annual_salary" | "target_hours_per_week">): number {
  if (e.pay_basis === "salary") {
    const paid = paidHoursOf(e);
    return paid > 0 ? num(e.annual_salary) / paid : 0;
  }
  return num(e.hourly_rate);
}

export function workersCompFor(
  e: Pick<EmployeeCostInputs, "workers_comp_class" | "workers_comp_rate">,
  settings: CostSettings
): { rate: number; className: string | null } {
  const cls = e.workers_comp_class ? settings.workers_comp_classes.find((c) => c.key === e.workers_comp_class) : undefined;
  if (cls) return { rate: num(cls.rate), className: cls.name };
  return { rate: num(e.workers_comp_rate), className: null };
}

/** Productive hours a year, and how they were arrived at. */
export function productiveHoursFor(
  e: Pick<EmployeeCostInputs, "productive_hours_override" | "target_hours_per_week">,
  source: ProductiveSource | undefined,
  settings: CostSettings
): { hours: number; basis: ProductiveBasis; measuredRatio: number | null } {
  const paid = paidHoursOf(e);
  const days = source?.daysCovered ?? 0;
  const paidInWindow = paid * (Math.min(days, 365) / 365);
  const measuredRatio = source && paidInWindow > 0 ? (source.hours / paidInWindow) * 100 : null;
  if (e.productive_hours_override !== null && e.productive_hours_override !== undefined) {
    return { hours: num(e.productive_hours_override), basis: "override", measuredRatio };
  }
  if (source?.fullYear) return { hours: num(source.hours), basis: "timesheets", measuredRatio };
  return { hours: paid * (num(settings.default_billable_ratio) / 100), basis: "estimate", measuredRatio };
}

/** The wage build-up for one person (no overhead yet). */
export function wageBuildUp(e: EmployeeCostInputs, settings: CostSettings) {
  const rate = hourlyRateOf(e);
  const paidHours = paidHoursOf(e);
  // Leave entitlements are written for a 38-hour week; part-timers get them pro rata.
  const scale = paidHours / STANDARD_PAID_HOURS;
  const alHours = num(settings.annual_leave_hours) * scale;
  const plHours = num(settings.personal_leave_hours) * scale;
  const phHours = num(settings.public_holiday_hours) * scale;
  const atWorkHours = Math.max(0, paidHours - alHours - plHours - phHours);

  const ordinary = rate * paidHours;
  const annualLeave = rate * alHours;
  const personalLeave = rate * plHours;
  const publicHolidays = rate * phHours;
  const wagesAtWork = ordinary - annualLeave - personalLeave - publicHolidays;
  const leaveLoading = annualLeave * (num(settings.leave_loading_rate) / 100);
  const lslAccrual = ordinary * (num(settings.lsl_accrual_rate) / 100);
  const superannuation = ordinary * (num(settings.super_rate) / 100);
  const wc = workersCompFor(e, settings);
  const workersComp = (ordinary + leaveLoading) * (wc.rate / 100);
  // Payroll tax is levied on wages including super.
  const payrollTax = (ordinary + leaveLoading + superannuation) * (num(settings.payroll_tax_rate) / 100);

  const vehicleFromFleet = e.vehicle_annual === null || e.vehicle_annual === undefined;
  const vehicle = vehicleFromFleet ? num(e.fleetVehicleAnnual) : num(e.vehicle_annual);
  const tools = num(e.tools_annual);
  const phone = num(e.phone_annual);
  const training = num(e.training_annual);
  const other = num(e.other_annual);

  const totalWageCost =
    wagesAtWork + annualLeave + leaveLoading + personalLeave + publicHolidays + lslAccrual +
    superannuation + workersComp + payrollTax + tools + vehicle + phone + training + other;

  return {
    hourlyRate: rate,
    paidHours,
    atWorkHours,
    wagesAtWork,
    annualLeave,
    leaveLoading,
    personalLeave,
    publicHolidays,
    lslAccrual,
    superannuation,
    workersComp,
    workersCompRate: wc.rate,
    workersCompClassName: wc.className,
    payrollTax,
    tools,
    vehicle,
    vehicleFromFleet,
    phone,
    training,
    other,
    totalWageCost,
  };
}

export interface CostModelInput {
  items: OverheadItem[];
  settings: CostSettings;
  employees: EmployeeCostInputs[];
  /** Work hours booked to jobs per person over the window. */
  productiveHours: Map<string, number>;
  /** null = no timesheets at all yet. */
  timesheetWindow: TimesheetWindow | null;
  /** billing_rate_config.qualified_base_rate — the sell rate for anyone without their own. */
  companyRate: number | null;
}

export interface CategoryTotal {
  category: string;
  total: number;
  share: number | null; // % of all overhead
  perHour: number | null;
}

export interface CostModel {
  settings: CostSettings;
  items: (OverheadItem & { share: number | null; perHour: number | null })[];
  categories: CategoryTotal[];
  overheadTotal: number;
  productiveHoursTotal: number;
  overheadRate: number | null;
  /** True while any billable person's hours are an estimate. */
  estimated: boolean;
  sheets: EmployeeSheet[];
}

type WageBuild = ReturnType<typeof wageBuildUp>;
type Productive = ReturnType<typeof productiveHoursFor>;

function assembleSheet(
  e: EmployeeCostInputs,
  billable: boolean,
  build: WageBuild,
  prod: Productive,
  overheadRate: number | null,
  companyRate: number | null
): EmployeeSheet {
    const paid = build.paidHours;
    const wageCostPerHour = prod.hours > 0 ? build.totalWageCost / prod.hours : null;
    const loaded = wageCostPerHour !== null && overheadRate !== null ? wageCostPerHour + overheadRate : wageCostPerHour;
    const ownRate = e.charge_out_rate !== null && e.charge_out_rate !== undefined && num(e.charge_out_rate) > 0 ? num(e.charge_out_rate) : null;
    const sellRate = ownRate ?? (companyRate && companyRate > 0 ? companyRate : null);
    const marginPerHour = billable && sellRate !== null && loaded !== null ? sellRate - loaded : null;
    return {
      staff_id: e.staff_id,
      name: e.name,
      trade_level: e.trade_level,
      billable,
      hourlyRate: build.hourlyRate,
      paidHours: paid,
      wagesAtWork: build.wagesAtWork,
      annualLeave: build.annualLeave,
      leaveLoading: build.leaveLoading,
      personalLeave: build.personalLeave,
      publicHolidays: build.publicHolidays,
      lslAccrual: build.lslAccrual,
      superannuation: build.superannuation,
      workersComp: build.workersComp,
      workersCompRate: build.workersCompRate,
      workersCompClassName: build.workersCompClassName,
      payrollTax: build.payrollTax,
      tools: build.tools,
      vehicle: build.vehicle,
      vehicleFromFleet: build.vehicleFromFleet,
      phone: build.phone,
      training: build.training,
      other: build.other,
      totalWageCost: build.totalWageCost,
      productiveHours: prod.hours,
      productiveBasis: prod.basis,
      billableRatio: paid > 0 ? (prod.hours / paid) * 100 : null,
      measuredRatio: prod.measuredRatio,
      wageCostPerHour,
      overheadRate: billable ? overheadRate : null,
      loadedCostPerHour: billable ? loaded : wageCostPerHour,
      sellRate: billable ? sellRate : null,
      sellRateIsCompany: billable && ownRate === null && sellRate !== null,
      marginPerHour,
      marginPct: marginPerHour !== null && sellRate ? (marginPerHour / sellRate) * 100 : null,
      annualMargin: marginPerHour !== null ? marginPerHour * prod.hours : null,
    };
}

/**
 * One person's sheet as it would be with these inputs — the cost sheet's live
 * preview. The overhead rate is recomputed with this person's productive
 * hours in place of their saved ones (`otherProductiveHours` = everyone
 * else's billable hours), so it matches what saving will give.
 */
export function previewSheet(
  e: EmployeeCostInputs,
  settings: CostSettings,
  source: ProductiveSource | undefined,
  ctx: { overheadTotal: number; otherProductiveHours: number; companyRate: number | null }
): EmployeeSheet {
  const billable = isBillable(e);
  const build = wageBuildUp(e, settings);
  const prod = productiveHoursFor(e, source, settings);
  const totalHours = ctx.otherProductiveHours + (billable ? prod.hours : 0);
  const overheadRate = totalHours > 0 ? ctx.overheadTotal / totalHours : null;
  return assembleSheet(e, billable, build, prod, overheadRate, ctx.companyRate);
}

export function computeCostModel(input: CostModelInput): CostModel {
  const { settings } = input;
  const active = input.items.filter((i) => i.active);
  const overheadTotal = active.reduce((s, i) => s + num(i.annual_amount), 0);

  const prelim = input.employees.map((e) => {
    const billable = isBillable(e);
    const build = wageBuildUp(e, settings);
    const source = input.timesheetWindow ? { ...input.timesheetWindow, hours: input.productiveHours.get(e.staff_id) ?? 0 } : undefined;
    const prod = productiveHoursFor(e, source, settings);
    return { e, billable, build, prod };
  });
  const billablePeople = prelim.filter((p) => p.billable);
  const productiveHoursTotal = billablePeople.reduce((s, p) => s + p.prod.hours, 0);
  const overheadRate = productiveHoursTotal > 0 ? overheadTotal / productiveHoursTotal : null;
  const estimated = billablePeople.some((p) => p.prod.basis === "estimate");

  const sheets: EmployeeSheet[] = prelim.map(({ e, billable, build, prod }) => assembleSheet(e, billable, build, prod, overheadRate, input.companyRate));

  const perHour = (amount: number) => (productiveHoursTotal > 0 ? amount / productiveHoursTotal : null);
  const share = (amount: number) => (overheadTotal > 0 ? (amount / overheadTotal) * 100 : null);

  const byCategory = new Map<string, number>();
  for (const i of active) byCategory.set(i.category, (byCategory.get(i.category) ?? 0) + num(i.annual_amount));
  const categoryOrder: string[] = [];
  for (const i of [...input.items].sort(itemOrder)) if (!categoryOrder.includes(i.category)) categoryOrder.push(i.category);

  return {
    settings,
    items: [...input.items].sort(itemOrder).map((i) => ({
      ...i,
      share: i.active ? share(num(i.annual_amount)) : null,
      perHour: i.active ? perHour(num(i.annual_amount)) : null,
    })),
    categories: categoryOrder.map((c) => {
      const total = byCategory.get(c) ?? 0;
      return { category: c, total, share: share(total), perHour: perHour(total) };
    }),
    overheadTotal,
    productiveHoursTotal,
    overheadRate,
    estimated,
    sheets,
  };
}

function itemOrder(a: OverheadItem, b: OverheadItem) {
  return a.sort_order - b.sort_order || a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
}

/** Billable people, worst margin per hour first (no sell rate sorts last). */
export function rankByMargin(sheets: EmployeeSheet[]): EmployeeSheet[] {
  return sheets
    .filter((s) => s.billable)
    .sort((a, b) => (a.marginPerHour ?? Infinity) - (b.marginPerHour ?? Infinity) || a.name.localeCompare(b.name));
}

export interface PersonWarning {
  staff_id: string;
  name: string;
  kind: "negative_margin" | "below_floor" | "low_billable_ratio" | "no_sell_rate";
  detail: string;
}

/** The weakest results, for the dashboard: negative margin, under the floor, billable ratio under target. */
export function personWarnings(sheets: EmployeeSheet[], settings: CostSettings): PersonWarning[] {
  const out: PersonWarning[] = [];
  for (const s of sheets) {
    if (!s.billable) continue;
    if (s.sellRate === null) {
      out.push({ staff_id: s.staff_id, name: s.name, kind: "no_sell_rate", detail: "No sell rate set" });
    } else if (s.marginPerHour !== null && s.marginPerHour < 0) {
      out.push({ staff_id: s.staff_id, name: s.name, kind: "negative_margin", detail: `Loses $${Math.abs(s.marginPerHour).toFixed(2)} an hour` });
    } else if (s.marginPct !== null && s.marginPct < num(settings.margin_floor_pct)) {
      out.push({ staff_id: s.staff_id, name: s.name, kind: "below_floor", detail: `Margin ${s.marginPct.toFixed(0)}% (floor ${num(settings.margin_floor_pct)}%)` });
    }
    // Only judged on a full year of timesheets (or an override). An estimate
    // is just the default ratio, and a part-year ratio is too thin to flag
    // anyone on — the screens show it as information instead.
    const ratio = s.productiveBasis === "estimate" ? null : s.billableRatio;
    if (ratio !== null && ratio < num(settings.target_billable_ratio)) {
      out.push({ staff_id: s.staff_id, name: s.name, kind: "low_billable_ratio", detail: `Billable ratio ${ratio.toFixed(0)}% (target ${num(settings.target_billable_ratio)}%)` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- quote check

export interface TradeRate {
  trade: string; // trade_level: 'qualified' | 'apprentice' | …
  loadedCostPerHour: number;
  people: number;
}

/** Loaded cost per trade, weighted by each person's productive hours. */
export function loadedCostByTrade(sheets: EmployeeSheet[]): TradeRate[] {
  const acc = new Map<string, { cost: number; hours: number; people: number }>();
  for (const s of sheets) {
    if (!s.billable || s.loadedCostPerHour === null || s.productiveHours <= 0) continue;
    const t = s.trade_level || "qualified";
    const a = acc.get(t) ?? { cost: 0, hours: 0, people: 0 };
    a.cost += s.loadedCostPerHour * s.productiveHours;
    a.hours += s.productiveHours;
    a.people += 1;
    acc.set(t, a);
  }
  return [...acc.entries()]
    .map(([trade, a]) => ({ trade, loadedCostPerHour: round2(a.cost / a.hours), people: a.people }))
    .sort((a, b) => b.loadedCostPerHour - a.loadedCostPerHour);
}

export interface QuoteLineCheck {
  sellRate: number;
  trade: string;
  loadedCostPerHour: number;
  marginPerHour: number;
  marginPct: number;
  belowFloor: boolean;
}

/** A quoted hourly sell rate against each trade's loaded cost. */
export function checkQuoteRate(sellRate: number, trades: TradeRate[], marginFloorPct: number): QuoteLineCheck[] {
  return trades.map((t) => {
    const marginPerHour = sellRate - t.loadedCostPerHour;
    const marginPct = sellRate > 0 ? (marginPerHour / sellRate) * 100 : -Infinity;
    return { sellRate, trade: t.trade, loadedCostPerHour: t.loadedCostPerHour, marginPerHour, marginPct, belowFloor: marginPct < marginFloorPct };
  });
}

// ---------------------------------------------------------------- snapshots

export interface SnapshotDetail {
  employees: { staff_id: string; name: string; trade_level: string | null; total_wage_cost: number; productive_hours: number; basis: ProductiveBasis; loaded_cost_per_hour: number | null; sell_rate: number | null }[];
  items: { category: string; name: string; annual_amount: number }[];
}

export interface SnapshotRow {
  taken_at: string;
  overhead_total: number;
  productive_hours: number;
  overhead_rate: number | null;
  estimated: boolean;
  detail: SnapshotDetail;
}

export function snapshotOf(model: CostModel): Omit<SnapshotRow, "taken_at"> {
  return {
    overhead_total: round2(model.overheadTotal),
    productive_hours: round2(model.productiveHoursTotal),
    overhead_rate: model.overheadRate === null ? null : round2(model.overheadRate),
    estimated: model.estimated,
    detail: {
      employees: model.sheets
        .filter((s) => s.billable)
        .map((s) => ({
          staff_id: s.staff_id,
          name: s.name,
          trade_level: s.trade_level,
          total_wage_cost: round2(s.totalWageCost),
          productive_hours: round2(s.productiveHours),
          basis: s.productiveBasis,
          loaded_cost_per_hour: s.loadedCostPerHour === null ? null : round2(s.loadedCostPerHour),
          sell_rate: s.sellRate === null ? null : round2(s.sellRate),
        })),
      items: model.items.filter((i) => i.active).map((i) => ({ category: i.category, name: i.name, annual_amount: round2(num(i.annual_amount)) })),
    },
  };
}

/** Whether a new snapshot says anything the latest one doesn't. */
export function snapshotChanged(latest: Pick<SnapshotRow, "overhead_total" | "overhead_rate" | "detail"> | null, next: Omit<SnapshotRow, "taken_at">): boolean {
  if (!latest) return true;
  if (num(latest.overhead_total) !== next.overhead_total) return true;
  if ((latest.overhead_rate === null ? null : num(latest.overhead_rate)) !== next.overhead_rate) return true;
  const key = (d: SnapshotDetail | undefined) =>
    JSON.stringify((d?.employees ?? []).map((e) => [e.staff_id, e.loaded_cost_per_hour, e.sell_rate]).sort());
  return key(latest.detail) !== key(next.detail);
}

/** The snapshot in force at a moment: the latest taken at or before it, else the earliest. */
export function snapshotAt<T extends Pick<SnapshotRow, "taken_at">>(snapshots: T[], at: string | Date): T | null {
  if (snapshots.length === 0) return null;
  const t = new Date(at).getTime();
  const sorted = [...snapshots].sort((a, b) => new Date(a.taken_at).getTime() - new Date(b.taken_at).getTime());
  let found: T | null = null;
  for (const s of sorted) {
    if (new Date(s.taken_at).getTime() <= t) found = s;
    else break;
  }
  return found ?? sorted[0];
}

// ---------------------------------------------------------------- settings validation

const LIMITS: Record<Exclude<keyof CostSettings, "workers_comp_classes">, [number, number]> = {
  super_rate: [0, 100],
  payroll_tax_rate: [0, 100],
  leave_loading_rate: [0, 100],
  annual_leave_hours: [0, 1000],
  personal_leave_hours: [0, 1000],
  public_holiday_hours: [0, 1000],
  lsl_accrual_rate: [0, 100],
  default_billable_ratio: [1, 100],
  target_billable_ratio: [1, 100],
  margin_floor_pct: [-100, 100],
};

export const COST_SETTING_KEYS = Object.keys(LIMITS) as (keyof typeof LIMITS)[];

/** Validates a partial cost_settings update from the browser. */
export function parseCostSettings(body: unknown): { ok: true; update: Partial<CostSettings> } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Nothing to save." };
  const b = body as Record<string, unknown>;
  const update: Partial<CostSettings> = {};
  for (const k of COST_SETTING_KEYS) {
    if (!(k in b)) continue;
    const v = Number(b[k]);
    const [lo, hi] = LIMITS[k];
    if (b[k] === null || b[k] === "" || !Number.isFinite(v) || v < lo || v > hi) {
      return { ok: false, error: `${k.replace(/_/g, " ")} must be between ${lo} and ${hi}.` };
    }
    (update as Record<string, number>)[k] = round2(v);
  }
  if ("workers_comp_classes" in b) {
    const list = b.workers_comp_classes;
    if (!Array.isArray(list) || list.length > 30) return { ok: false, error: "Workers comp classes must be a list (30 at most)." };
    const seen = new Set<string>();
    const classes: WorkersCompClass[] = [];
    for (const raw of list) {
      const c = (raw ?? {}) as Record<string, unknown>;
      const name = String(c.name ?? "").trim();
      const rate = Number(c.rate);
      if (!name || name.length > 60) return { ok: false, error: "Each workers comp class needs a name (60 characters at most)." };
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) return { ok: false, error: `Workers comp rate for ${name} must be between 0 and 100.` };
      const key = String(c.key ?? "").trim() || slug(name);
      if (!/^[a-z0-9_-]{1,40}$/.test(key) || seen.has(key)) return { ok: false, error: `Workers comp class ${name} needs a unique key.` };
      seen.add(key);
      classes.push({ key, name, rate: round2(rate) });
    }
    update.workers_comp_classes = classes;
  }
  if (Object.keys(update).length === 0) return { ok: false, error: "Nothing to save." };
  return { ok: true, update };
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "class";
}

/** Reads a cost_settings row (or nothing) into settings, defaults filling gaps. */
export function settingsFromRow(row: Record<string, unknown> | null | undefined): CostSettings {
  const s: CostSettings = { ...DEFAULT_COST_SETTINGS };
  if (!row) return s;
  for (const k of COST_SETTING_KEYS) {
    if (row[k] !== null && row[k] !== undefined && Number.isFinite(Number(row[k]))) (s as unknown as Record<string, number>)[k] = Number(row[k]);
  }
  if (Array.isArray(row.workers_comp_classes)) {
    s.workers_comp_classes = (row.workers_comp_classes as Record<string, unknown>[])
      .filter((c) => c && typeof c.key === "string" && typeof c.name === "string")
      .map((c) => ({ key: String(c.key), name: String(c.name), rate: num(c.rate) }));
  }
  return s;
}

// ---------------------------------------------------------------- overhead line validation

export interface OverheadItemWrite {
  category?: string;
  name?: string;
  annual_amount?: number;
  notes?: string | null;
  active?: boolean;
  sort_order?: number;
}

export function parseOverheadItem(body: unknown, creating: boolean): { ok: true; item: OverheadItemWrite } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Nothing to save." };
  const b = body as Record<string, unknown>;
  const item: OverheadItemWrite = {};
  if ("category" in b || creating) {
    const c = String(b.category ?? "").trim();
    if (!c || c.length > 60) return { ok: false, error: "Category is required (60 characters at most)." };
    item.category = c;
  }
  if ("name" in b || creating) {
    const n = String(b.name ?? "").trim();
    if (!n || n.length > 120) return { ok: false, error: "Line name is required (120 characters at most)." };
    item.name = n;
  }
  if ("annual_amount" in b) {
    const raw = b.annual_amount === "" || b.annual_amount === null ? 0 : Number(b.annual_amount);
    if (!Number.isFinite(raw) || raw < 0 || raw > 100_000_000) return { ok: false, error: "Annual amount must be $0 or more." };
    item.annual_amount = round2(raw);
  }
  if ("notes" in b) {
    const n = b.notes === null ? "" : String(b.notes).trim();
    if (n.length > 500) return { ok: false, error: "Notes must be 500 characters at most." };
    item.notes = n || null;
  }
  if ("active" in b) {
    if (typeof b.active !== "boolean") return { ok: false, error: "Active must be true or false." };
    item.active = b.active;
  }
  if ("sort_order" in b) {
    const s = Number(b.sort_order);
    if (!Number.isInteger(s) || Math.abs(s) > 1_000_000) return { ok: false, error: "Sort order must be a whole number." };
    item.sort_order = s;
  }
  if (Object.keys(item).length === 0) return { ok: false, error: "Nothing to save." };
  return { ok: true, item };
}

// ---------------------------------------------------------------- employee sheet validation

export const EMPLOYEE_SHEET_COLUMNS = [
  "pay_basis",
  "hourly_rate",
  "annual_salary",
  "target_hours_per_week",
  "workers_comp_class",
  "tools_annual",
  "vehicle_annual",
  "phone_annual",
  "training_annual",
  "annual_fixed_oncosts",
  "productive_hours_override",
  "billable",
  "charge_out_rate",
] as const;

export type EmployeeSheetWrite = Partial<Record<(typeof EMPLOYEE_SHEET_COLUMNS)[number], string | number | boolean | null>>;

const NULLABLE_MONEY = ["annual_salary", "tools_annual", "vehicle_annual", "phone_annual", "training_annual", "charge_out_rate"] as const;

export function parseEmployeeSheet(body: unknown, classKeys: string[]): { ok: true; staffId: string; update: EmployeeSheetWrite } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Nothing to save." };
  const b = body as Record<string, unknown>;
  const staffId = String(b.staff_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(staffId)) return { ok: false, error: "Pick a staff member." };
  const update: EmployeeSheetWrite = {};
  const blank = (v: unknown) => v === null || v === undefined || v === "";

  if ("pay_basis" in b) {
    if (b.pay_basis !== "hourly" && b.pay_basis !== "salary") return { ok: false, error: "Pay basis must be hourly or salary." };
    update.pay_basis = b.pay_basis;
  }
  if ("hourly_rate" in b) {
    const v = blank(b.hourly_rate) ? 0 : Number(b.hourly_rate);
    if (!Number.isFinite(v) || v < 0 || v > 1000) return { ok: false, error: "Base hourly rate must be between $0 and $1,000." };
    update.hourly_rate = round2(v);
  }
  if ("target_hours_per_week" in b) {
    const v = Number(b.target_hours_per_week);
    if (blank(b.target_hours_per_week) || !Number.isFinite(v) || v <= 0 || v > 80) return { ok: false, error: "Paid hours a week must be between 1 and 80." };
    update.target_hours_per_week = round2(v);
  }
  for (const k of NULLABLE_MONEY) {
    if (!(k in b)) continue;
    if (blank(b[k])) {
      update[k] = null;
      continue;
    }
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0 || v > 10_000_000) return { ok: false, error: `${k.replace(/_/g, " ")} must be $0 or more.` };
    update[k] = round2(v);
  }
  if ("annual_fixed_oncosts" in b) {
    const v = blank(b.annual_fixed_oncosts) ? 0 : Number(b.annual_fixed_oncosts);
    if (!Number.isFinite(v) || v < 0 || v > 10_000_000) return { ok: false, error: "Other on-costs must be $0 or more." };
    update.annual_fixed_oncosts = round2(v);
  }
  if ("productive_hours_override" in b) {
    if (blank(b.productive_hours_override)) update.productive_hours_override = null;
    else {
      const v = Number(b.productive_hours_override);
      if (!Number.isFinite(v) || v < 0 || v > 5000) return { ok: false, error: "Productive hours must be between 0 and 5,000." };
      update.productive_hours_override = round2(v);
    }
  }
  if ("workers_comp_class" in b) {
    if (blank(b.workers_comp_class)) update.workers_comp_class = null;
    else if (!classKeys.includes(String(b.workers_comp_class))) return { ok: false, error: "Unknown workers comp class." };
    else update.workers_comp_class = String(b.workers_comp_class);
  }
  if ("billable" in b) {
    if (b.billable !== null && typeof b.billable !== "boolean") return { ok: false, error: "Billable must be yes, no or default." };
    update.billable = b.billable as boolean | null;
  }
  if (Object.keys(update).length === 0) return { ok: false, error: "Nothing to save." };
  return { ok: true, staffId, update };
}

/** Error codes PostgREST/Postgres give when 0142 isn't applied yet. */
export function isOverheadMissing(code: string | undefined | null): boolean {
  return code === "42P01" || code === "PGRST205" || code === "42703" || code === "PGRST204";
}
