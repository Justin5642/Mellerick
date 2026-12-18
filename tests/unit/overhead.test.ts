import { describe, it, expect } from "vitest";
import {
  DEFAULT_COST_SETTINGS,
  STANDARD_PAID_HOURS,
  checkQuoteRate,
  computeCostModel,
  isBillable,
  loadedCostByTrade,
  parseCostSettings,
  parseEmployeeSheet,
  parseOverheadItem,
  personWarnings,
  previewSheet,
  productiveHoursFor,
  rankByMargin,
  settingsFromRow,
  snapshotAt,
  snapshotChanged,
  snapshotOf,
  wageBuildUp,
  type CostSettings,
  type EmployeeCostInputs,
  type OverheadItem,
} from "@/lib/overhead";

const settings: CostSettings = { ...DEFAULT_COST_SETTINGS, payroll_tax_rate: 0 };

const emp = (over: Partial<EmployeeCostInputs> = {}): EmployeeCostInputs => ({
  staff_id: "a",
  name: "Alex",
  role: "technician",
  trade_level: "qualified",
  pay_basis: "hourly",
  hourly_rate: 40,
  annual_salary: null,
  target_hours_per_week: 38,
  workers_comp_rate: 3,
  workers_comp_class: null,
  tools_annual: null,
  vehicle_annual: null,
  phone_annual: null,
  training_annual: null,
  other_annual: 0,
  productive_hours_override: null,
  billable: null,
  charge_out_rate: 120,
  fleetVehicleAnnual: 0,
  ...over,
});

const item = (amount: number, over: Partial<OverheadItem> = {}): OverheadItem => ({
  id: Math.random().toString(36),
  category: "Insurance",
  name: "Public liability",
  annual_amount: amount,
  notes: null,
  active: true,
  sort_order: 0,
  ...over,
});

const fullYear = { fullYear: true, daysCovered: 365 };

describe("wageBuildUp", () => {
  it("splits a full year's ordinary pay into work, leave and public holidays without counting leave twice", () => {
    const b = wageBuildUp(emp(), settings);
    const ordinary = 40 * STANDARD_PAID_HOURS; // 79,040
    expect(b.paidHours).toBe(1976);
    expect(b.wagesAtWork + b.annualLeave + b.personalLeave + b.publicHolidays).toBeCloseTo(ordinary, 6);
    expect(b.annualLeave).toBeCloseTo(40 * 152, 6);
    expect(b.personalLeave).toBeCloseTo(40 * 76, 6);
    expect(b.publicHolidays).toBeCloseTo(40 * 83.6, 6);
  });

  it("adds only loading, LSL and on-costs on top of ordinary pay", () => {
    const b = wageBuildUp(emp(), settings);
    const ordinary = 40 * 1976;
    const loading = 40 * 152 * 0.175;
    const lsl = ordinary * 0.0167;
    const sup = ordinary * 0.12;
    const wc = (ordinary + loading) * 0.03;
    expect(b.leaveLoading).toBeCloseTo(loading, 6);
    expect(b.lslAccrual).toBeCloseTo(lsl, 6);
    expect(b.superannuation).toBeCloseTo(sup, 6);
    expect(b.workersComp).toBeCloseTo(wc, 6);
    expect(b.payrollTax).toBe(0);
    expect(b.totalWageCost).toBeCloseTo(ordinary + loading + lsl + sup + wc, 6);
  });

  it("levies payroll tax on wages including super", () => {
    const b = wageBuildUp(emp(), { ...settings, payroll_tax_rate: 4.85 });
    expect(b.payrollTax).toBeCloseTo((b.wagesAtWork + b.annualLeave + b.personalLeave + b.publicHolidays + b.leaveLoading + b.superannuation) * 0.0485, 6);
  });

  it("uses the trade class's workers comp rate, falling back to the person's own", () => {
    const s = { ...settings, workers_comp_classes: [{ key: "plumber", name: "Plumbing", rate: 6 }] };
    expect(wageBuildUp(emp({ workers_comp_class: "plumber" }), s).workersCompRate).toBe(6);
    expect(wageBuildUp(emp({ workers_comp_class: "gone" }), s).workersCompRate).toBe(3);
    expect(wageBuildUp(emp(), s).workersCompClassName).toBeNull();
  });

  it("derives an hourly rate from a salary", () => {
    const b = wageBuildUp(emp({ pay_basis: "salary", annual_salary: 98_800, hourly_rate: 0 }), settings);
    expect(b.hourlyRate).toBeCloseTo(50, 6);
  });

  it("pro-rates leave for part-timers", () => {
    const b = wageBuildUp(emp({ target_hours_per_week: 19 }), settings);
    expect(b.annualLeave).toBeCloseTo(40 * 76, 6);
  });

  it("adds personal costs, and uses the Fleet vehicle unless one is entered", () => {
    const fromFleet = wageBuildUp(emp({ fleetVehicleAnnual: 9000, tools_annual: 500, phone_annual: 600, training_annual: 700, other_annual: 100 }), settings);
    expect(fromFleet.vehicle).toBe(9000);
    expect(fromFleet.vehicleFromFleet).toBe(true);
    const base = wageBuildUp(emp(), settings).totalWageCost;
    expect(fromFleet.totalWageCost - base).toBeCloseTo(9000 + 500 + 600 + 700 + 100, 6);
    const entered = wageBuildUp(emp({ fleetVehicleAnnual: 9000, vehicle_annual: 4000 }), settings);
    expect(entered.vehicle).toBe(4000);
    expect(entered.vehicleFromFleet).toBe(false);
  });

  it("is zero for zero paid hours, not NaN", () => {
    const b = wageBuildUp(emp({ target_hours_per_week: 0, pay_basis: "salary", annual_salary: 50_000 }), settings);
    expect(b.totalWageCost).toBe(0);
  });
});

describe("productiveHoursFor", () => {
  it("uses timesheets once they cover 12 months", () => {
    expect(productiveHoursFor(emp(), { ...fullYear, hours: 1500 }, settings)).toMatchObject({ hours: 1500, basis: "timesheets" });
  });

  it("estimates from the default billable ratio until then, and reports the ratio so far", () => {
    const r = productiveHoursFor(emp(), { fullYear: false, daysCovered: 73, hours: 260 }, settings);
    expect(r.basis).toBe("estimate");
    expect(r.hours).toBeCloseTo(1976 * 0.65, 6);
    // 73 days ≈ 1/5 of a year → 395.2 paid hours in the window
    expect(r.measuredRatio).toBeCloseTo((260 / (1976 * 73 / 365)) * 100, 6);
  });

  it("estimates with no timesheets at all", () => {
    expect(productiveHoursFor(emp(), undefined, settings)).toMatchObject({ basis: "estimate", measuredRatio: null });
  });

  it("lets a manual override win", () => {
    expect(productiveHoursFor(emp({ productive_hours_override: 800 }), { ...fullYear, hours: 1500 }, settings)).toMatchObject({ hours: 800, basis: "override" });
  });
});

describe("isBillable", () => {
  it("defaults technicians to billable and office to not", () => {
    expect(isBillable({ billable: null, role: "technician" })).toBe(true);
    expect(isBillable({ billable: null, role: "office" })).toBe(false);
    expect(isBillable({ billable: true, role: "office" })).toBe(true);
    expect(isBillable({ billable: false, role: "technician" })).toBe(false);
  });
});

describe("computeCostModel", () => {
  const model = computeCostModel({
    items: [item(30_000), item(20_000, { category: "Premises", name: "Rent", sort_order: 10 }), item(99_999, { active: false, name: "Old" })],
    settings,
    employees: [
      emp({ staff_id: "a", name: "Alex" }),
      emp({ staff_id: "b", name: "Bo", charge_out_rate: 50, trade_level: "apprentice", hourly_rate: 20 }),
      emp({ staff_id: "o", name: "Olive", role: "office" }),
    ],
    productiveHours: new Map([["a", 1500], ["b", 1000], ["o", 0]]),
    timesheetWindow: fullYear,
    companyRate: 110,
  });

  it("sums active lines only, divided by billable staff's productive hours", () => {
    expect(model.overheadTotal).toBe(50_000);
    expect(model.productiveHoursTotal).toBe(2500);
    expect(model.overheadRate).toBe(20);
    expect(model.estimated).toBe(false);
  });

  it("gives each line and category its share and cost per productive hour", () => {
    const ins = model.categories.find((c) => c.category === "Insurance")!;
    expect(ins.total).toBe(30_000);
    expect(ins.share).toBeCloseTo(60, 6);
    expect(ins.perHour).toBeCloseTo(12, 6);
    const old = model.items.find((i) => i.name === "Old")!;
    expect(old.share).toBeNull();
  });

  it("loaded cost = wage cost per productive hour + overhead rate; margin = sell − loaded", () => {
    const a = model.sheets.find((s) => s.staff_id === "a")!;
    expect(a.wageCostPerHour).toBeCloseTo(a.totalWageCost / 1500, 6);
    expect(a.loadedCostPerHour).toBeCloseTo(a.totalWageCost / 1500 + 20, 6);
    expect(a.marginPerHour).toBeCloseTo(120 - a.loadedCostPerHour!, 6);
    expect(a.billableRatio).toBeCloseTo((1500 / 1976) * 100, 6);
  });

  it("leaves non-billable staff out of the overhead rate and margins", () => {
    const o = model.sheets.find((s) => s.staff_id === "o")!;
    expect(o.billable).toBe(false);
    expect(o.marginPerHour).toBeNull();
    expect(o.overheadRate).toBeNull();
  });

  it("falls back to the company rate for anyone without a sell rate", () => {
    const m = computeCostModel({ items: [], settings, employees: [emp({ charge_out_rate: null })], productiveHours: new Map(), timesheetWindow: null, companyRate: 110 });
    expect(m.sheets[0].sellRate).toBe(110);
    expect(m.sheets[0].sellRateIsCompany).toBe(true);
    expect(m.estimated).toBe(true);
  });

  it("ranks people worst margin first and flags the weak ones", () => {
    expect(rankByMargin(model.sheets).map((s) => s.staff_id)).toEqual(["b", "a"]);
    const w = personWarnings(model.sheets, settings);
    expect(w.find((x) => x.staff_id === "b")?.kind).toBe("negative_margin");
    expect(w.some((x) => x.staff_id === "o")).toBe(false);
  });

  it("flags a billable ratio under target", () => {
    const m = computeCostModel({ items: [], settings, employees: [emp()], productiveHours: new Map([["a", 900]]), timesheetWindow: fullYear, companyRate: null });
    expect(personWarnings(m.sheets, settings).map((x) => x.kind)).toContain("low_billable_ratio");
  });

  it("doesn't flag the billable ratio on part-year timesheets", () => {
    const m = computeCostModel({ items: [], settings, employees: [emp()], productiveHours: new Map([["a", 50]]), timesheetWindow: { fullYear: false, daysCovered: 150 }, companyRate: null });
    expect(m.sheets[0].measuredRatio).toBeLessThan(10);
    expect(personWarnings(m.sheets, settings).map((x) => x.kind)).not.toContain("low_billable_ratio");
  });

  it("previewSheet matches the model for the same inputs", () => {
    const a = model.sheets.find((s) => s.staff_id === "a")!;
    const p = previewSheet(emp({ staff_id: "a", name: "Alex" }), settings, { ...fullYear, hours: 1500 }, { overheadTotal: 50_000, otherProductiveHours: 1000, companyRate: 110 });
    expect(p.loadedCostPerHour).toBeCloseTo(a.loadedCostPerHour!, 6);
    expect(p.overheadRate).toBeCloseTo(20, 6);
  });
});

describe("quote check", () => {
  const model = computeCostModel({
    items: [item(25_000)],
    settings,
    employees: [emp({ staff_id: "a" }), emp({ staff_id: "b", trade_level: "apprentice", hourly_rate: 20 })],
    productiveHours: new Map([["a", 1250], ["b", 1250]]),
    timesheetWindow: fullYear,
    companyRate: null,
  });

  it("averages loaded cost per trade, dearest first", () => {
    const t = loadedCostByTrade(model.sheets);
    expect(t.map((x) => x.trade)).toEqual(["qualified", "apprentice"]);
    expect(t[0].loadedCostPerHour).toBeCloseTo(model.sheets[0].loadedCostPerHour!, 2);
  });

  it("warns when the margin falls below the floor", () => {
    const trades = [{ trade: "qualified", loadedCostPerHour: 90, people: 1 }];
    expect(checkQuoteRate(100, trades, 15)[0]).toMatchObject({ marginPerHour: 10, belowFloor: true });
    expect(checkQuoteRate(120, trades, 15)[0].belowFloor).toBe(false);
  });
});

describe("snapshots", () => {
  const model = computeCostModel({ items: [item(10_000)], settings, employees: [emp()], productiveHours: new Map([["a", 1000]]), timesheetWindow: fullYear, companyRate: null });
  const snap = snapshotOf(model);

  it("records the rates and only changes when they do", () => {
    expect(snap.overhead_rate).toBe(10);
    expect(snapshotChanged(null, snap)).toBe(true);
    expect(snapshotChanged({ ...snap }, snap)).toBe(false);
    expect(snapshotChanged({ ...snap, overhead_total: 9000 }, snap)).toBe(true);
  });

  it("finds the snapshot in force at a date", () => {
    const list = [{ taken_at: "2026-01-01T00:00:00Z", id: 1 }, { taken_at: "2026-06-01T00:00:00Z", id: 2 }];
    expect(snapshotAt(list, "2026-03-01")?.id).toBe(1);
    expect(snapshotAt(list, "2026-07-01")?.id).toBe(2);
    expect(snapshotAt(list, "2025-01-01")?.id).toBe(1);
    expect(snapshotAt([], "2026-01-01")).toBeNull();
  });
});

describe("validation", () => {
  it("overhead lines", () => {
    expect(parseOverheadItem({ category: "Insurance", name: "PL", annual_amount: "1200.555" }, true)).toEqual({ ok: true, item: { category: "Insurance", name: "PL", annual_amount: 1200.56 } });
    expect(parseOverheadItem({ name: "PL" }, true).ok).toBe(false);
    expect(parseOverheadItem({ annual_amount: -1 }, false).ok).toBe(false);
    expect(parseOverheadItem({ active: "no" }, false).ok).toBe(false);
    expect(parseOverheadItem({}, false).ok).toBe(false);
  });

  it("cost settings", () => {
    expect(parseCostSettings({ super_rate: "12.5" })).toEqual({ ok: true, update: { super_rate: 12.5 } });
    expect(parseCostSettings({ default_billable_ratio: 0 }).ok).toBe(false);
    const r = parseCostSettings({ workers_comp_classes: [{ name: "Plumbing", rate: 4 }, { name: "Drainage", rate: "5.5" }] });
    expect(r).toEqual({ ok: true, update: { workers_comp_classes: [{ key: "plumbing", name: "Plumbing", rate: 4 }, { key: "drainage", name: "Drainage", rate: 5.5 }] } });
    expect(parseCostSettings({ workers_comp_classes: [{ name: "A", rate: 1 }, { name: "A", rate: 2 }] }).ok).toBe(false);
  });

  it("employee sheets", () => {
    const id = "11111111-1111-1111-1111-111111111111";
    expect(parseEmployeeSheet({ staff_id: id, tools_annual: "", workers_comp_class: "plumber", billable: null }, ["plumber"])).toEqual({
      ok: true,
      staffId: id,
      update: { tools_annual: null, workers_comp_class: "plumber", billable: null },
    });
    expect(parseEmployeeSheet({ staff_id: id, workers_comp_class: "nope" }, ["plumber"]).ok).toBe(false);
    expect(parseEmployeeSheet({ staff_id: id, target_hours_per_week: 0 }, []).ok).toBe(false);
    expect(parseEmployeeSheet({ staff_id: "x", hourly_rate: 40 }, []).ok).toBe(false);
  });

  it("reads a settings row, keeping defaults for gaps", () => {
    const s = settingsFromRow({ super_rate: "11", workers_comp_classes: [{ key: "x", name: "X", rate: "2" }, { bad: true }] });
    expect(s.super_rate).toBe(11);
    expect(s.payroll_tax_rate).toBe(DEFAULT_COST_SETTINGS.payroll_tax_rate);
    expect(s.workers_comp_classes).toEqual([{ key: "x", name: "X", rate: 2 }]);
  });
});
