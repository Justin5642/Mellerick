import { describe, it, expect } from "vitest";
import {
  addMonths,
  centreRows,
  fyLabel,
  fyStartYear,
  monthsBetween,
  plFor,
  plGroup,
  plSections,
  reportPeriods,
  saleSign,
  splitShares,
  sumPeriod,
  turnoverByCostCentre,
  turnoverByMonth,
  turnoverCsv,
  NOT_SPLIT,
  type PlLine,
  type XeroSale,
} from "@/lib/turnover-report";

const sale = (id: string, date: string | null, sub: number, extra: Partial<XeroSale> = {}): XeroSale => ({
  xero_invoice_id: id,
  type: "ACCREC",
  status: "AUTHORISED",
  invoice_date: date,
  sub_total: sub,
  ...extra,
});

describe("periods", () => {
  it("moves across years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("puts July in the new financial year and June in the old", () => {
    expect(fyStartYear("2026-07")).toBe(2026);
    expect(fyStartYear("2026-06")).toBe(2025);
    expect(fyStartYear("2027-01")).toBe(2026);
    expect(fyLabel(2026)).toBe("FY 2026–27");
    expect(fyLabel(2099)).toBe("FY 2099–00");
  });

  it("builds the last 12 months, FY to date and last FY from a Melbourne day", () => {
    const r = reportPeriods("2026-12-01");
    expect(r.months).toHaveLength(12);
    expect(r.months[0]).toBe("2026-01");
    expect(r.months[11]).toBe("2026-12");
    expect(r.periods.map((p) => [p.key, p.from, p.to])).toEqual([
      ["last12", "2026-01", "2026-12"],
      ["fytd", "2026-07", "2026-12"],
      ["lastFy", "2025-07", "2026-06"],
    ]);
    expect(r.periods[1].label).toBe("FY 2026–27 to date");
    expect(r.earliest).toBe("2025-07");
  });

  it("on 1 July the financial year to date is one month", () => {
    const r = reportPeriods("2027-07-01");
    expect(r.periods[1]).toMatchObject({ from: "2027-07", to: "2027-07" });
    expect(r.periods[2]).toMatchObject({ from: "2026-07", to: "2027-06" });
  });
});

describe("turnover", () => {
  it("counts authorised and paid sales invoices only, and subtracts credit notes", () => {
    expect(saleSign({ type: "ACCREC", status: "PAID" })).toBe(1);
    expect(saleSign({ type: "ACCREC", status: "DRAFT" })).toBe(0);
    expect(saleSign({ type: "ACCREC", status: "VOIDED" })).toBe(0);
    expect(saleSign({ type: "ACCPAY", status: "PAID" })).toBe(0);
    expect(saleSign({ type: "ACCRECCREDIT", status: "AUTHORISED" })).toBe(-1);

    const m = turnoverByMonth([
      sale("a", "2026-11-03", 1000),
      sale("b", "2026-11-30", "250.50" as unknown as number),
      sale("c", "2026-12-01", 400),
      sale("d", "2026-11-10", 100, { type: "ACCRECCREDIT" }),
      sale("e", "2026-11-10", 999, { status: "VOIDED" }),
      sale("f", null, 50),
    ]);
    expect(m.get("2026-11")).toBe(1150.5);
    expect(m.get("2026-12")).toBe(400);
    expect(sumPeriod(m, { from: "2026-11", to: "2026-12" })).toBe(1550.5);
    expect(sumPeriod(m, { from: "2027-01", to: "2027-06" })).toBe(0);
  });

  it("buckets by the invoice's own date, not shifted by time zone", () => {
    // 30 June is last FY, 1 July this FY — a UTC conversion would move them.
    const m = turnoverByMonth([sale("a", "2026-06-30", 10), sale("b", "2026-07-01", 20)]);
    expect(m.get("2026-06")).toBe(10);
    expect(m.get("2026-07")).toBe(20);
  });
});

describe("turnover by cost centre", () => {
  const pos = [
    { id: "po1", job_id: "j1", po_number: "4500123" },
    { id: "po2", job_id: "j1", po_number: "4500999" },
  ];
  const lines = [
    { po_id: "po1", cost_centre_id: "drain", allocated_amount: 7500 },
    { po_id: "po1", cost_centre_id: "transport", allocated_amount: 2500 },
    { po_id: "po2", cost_centre_id: "plumb", allocated_amount: 10000 },
    { po_id: "po2", cost_centre_id: null, allocated_amount: 0 },
  ];
  const posByJob = new Map([["j1", pos]]);
  const linesByPo = new Map([
    ["po1", lines.slice(0, 2)],
    ["po2", lines.slice(2)],
  ]);

  it("splits by the named PO's lines", () => {
    const s = splitShares({ job_id: "j1", customer_po: " 4500123 " }, posByJob, linesByPo);
    expect(Object.fromEntries(s)).toEqual({ drain: 0.75, transport: 0.25 });
  });

  it("falls back to all the job's POs when the PO isn't named", () => {
    const s = splitShares({ job_id: "j1", customer_po: null }, posByJob, linesByPo);
    expect(s.get("drain")).toBeCloseTo(0.375);
    expect(s.get("plumb")).toBeCloseTo(0.5);
  });

  it("is all Not split with no job or nothing allocated", () => {
    expect(Object.fromEntries(splitShares(null, posByJob, linesByPo))).toEqual({ [NOT_SPLIT]: 1 });
    expect(Object.fromEntries(splitShares({ job_id: "j9", customer_po: null }, posByJob, linesByPo))).toEqual({ [NOT_SPLIT]: 1 });
  });

  it("sends an untagged line's share to Not split", () => {
    const s = splitShares({ job_id: "j2", customer_po: null }, new Map([["j2", [{ id: "p", job_id: "j2", po_number: null }]]]), new Map([["p", [{ po_id: "p", cost_centre_id: null, allocated_amount: 100 }, { po_id: "p", cost_centre_id: "civil", allocated_amount: 300 }]]]));
    expect(Object.fromEntries(s)).toEqual({ [NOT_SPLIT]: 0.25, civil: 0.75 });
  });

  it("totals per centre per month and matches the turnover", () => {
    const sales = [sale("x1", "2026-11-05", 1000), sale("x2", "2026-11-06", 500)];
    const by = turnoverByCostCentre(sales, [{ xero_invoice_id: "x1", job_id: "j1", customer_po: "4500123" }], pos, lines);
    expect(by.get("drain")?.get("2026-11")).toBe(750);
    expect(by.get("transport")?.get("2026-11")).toBe(250);
    expect(by.get(NOT_SPLIT)?.get("2026-11")).toBe(500);
    const rows = centreRows(by, [
      { id: "transport", name: "Transport", sort_order: 2 },
      { id: "drain", name: "Below Ground Drainage", sort_order: 1 },
      { id: "plumb", name: "Above Ground Plumbing", sort_order: 3 },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Below Ground Drainage", "Transport", "Not split"]);
    const total = rows.reduce((t, r) => t + sumPeriod(r.byMonth, { from: "2026-11", to: "2026-11" }), 0);
    expect(total).toBe(1500);
  });
});

describe("profit & loss", () => {
  const pl: PlLine[] = [
    { month: "2026-11-01", section: "Income", account_name: "Sales", amount: 100000 },
    { month: "2026-11-01", section: "Less Cost of Sales", account_name: "Materials", amount: 40000 },
    { month: "2026-11-01", section: "Less Cost of Sales", account_name: "Subcontractors", amount: "10000" },
    { month: "2026-11-01", section: "Plus Other Income", account_name: "Interest", amount: 500 },
    { month: "2026-11-01", section: "Less Operating Expenses", account_name: "Wages", amount: 30000 },
    { month: "2026-11-01", section: "Less Operating Expenses", account_name: "Fuel", amount: 5000 },
    { month: "2026-10-01", section: "Trading Income", account_name: "Sales", amount: 20000 },
    { month: "2026-10-01", section: "Less Operating Expenses", account_name: "Wages", amount: 25000 },
  ];

  it("groups Xero's sections", () => {
    expect(plGroup("Income")).toBe("income");
    expect(plGroup("Trading Income")).toBe("income");
    expect(plGroup("Less Cost of Sales")).toBe("cost_of_sales");
    expect(plGroup("Plus Other Income")).toBe("other_income");
    expect(plGroup("Less Operating Expenses")).toBe("expenses");
    expect(plGroup("Something new")).toBe("expenses");
  });

  it("works out gross and net profit and the margin", () => {
    const f = plFor(pl, { from: "2026-11", to: "2026-11" });
    expect(f).toEqual({
      income: 100000,
      costOfSales: 50000,
      grossProfit: 50000,
      grossMarginPct: 50,
      otherIncome: 500,
      expenses: 35000,
      netProfit: 15500,
    });
    const both = plFor(pl, { from: "2026-10", to: "2026-11" });
    expect(both.netProfit).toBe(10500);
    expect(plFor(pl, { from: "2026-09", to: "2026-09" }).grossMarginPct).toBeNull();
  });

  it("lists sections in P&L order with their accounts A–Z", () => {
    const s = plSections(pl);
    expect(s.map((x) => x.section)).toEqual(["Income", "Trading Income", "Less Cost of Sales", "Plus Other Income", "Less Operating Expenses"]);
    const opex = s.find((x) => x.section === "Less Operating Expenses")!;
    expect(opex.accounts.map((a) => a.account)).toEqual(["Fuel", "Wages"]);
    expect(opex.accounts[1].byMonth.get("2026-10")).toBe(25000);
  });

  it("writes a CSV with months then periods", () => {
    const { months, periods } = reportPeriods("2026-11-15");
    const csv = turnoverCsv({
      months,
      periods,
      turnover: turnoverByMonth([sale("a", "2026-11-02", 1234.5)]),
      centres: [{ id: "drain", name: "Drainage, below ground", byMonth: new Map([["2026-11", 1234.5]]) }],
      pl,
      plAvailable: true,
    });
    const rows = csv.trim().split("\n");
    expect(rows[0]).toBe('Period,Turnover ex GST,"Turnover — Drainage, below ground",Income,Cost of sales,Gross profit,Gross margin %,Other income,Operating expenses,Net profit');
    expect(rows).toHaveLength(1 + 12 + 3);
    expect(rows[12]).toBe("2026-11,1234.5,1234.5,100000,50000,50000,50,500,35000,15500");
    expect(rows[13].startsWith("Last 12 months,1234.5")).toBe(true);
  });
});
