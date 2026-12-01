// Reports → Turnover & profit (Justin, 1 Dec 2026: "turnover, annual
// turnover, plumbing — last 12 months (same as Simpro). Profit/loss would be
// better. Iggy uses this.").
//
// Pure maths over the Xero mirror (migration 0105) — Xero is the record:
//   * TURNOVER = sales invoiced, ex GST: `xero_invoices` ACCREC rows that are
//     AUTHORISED or PAID, summed on `sub_total` by invoice date. Drafts,
//     voided and deleted invoices are not turnover. A sales credit note
//     (ACCRECCREDIT) is subtracted — the 0105 sync mirrors only ACCREC and
//     ACCPAY today, so this only matters if it ever mirrors credits.
//   * BY LINE OF BUSINESS: a Xero invoice the app pushed (its id is on an app
//     invoice) is split across company cost centres by its builder PO's lines
//     (by allocated amount) — the PO named in the invoice's Customer PO, else
//     every PO on its job. Anything else is "Not split".
//   * PROFIT & LOSS: `xero_pl_monthly` (one row per account line per month),
//     grouped by Xero's own P&L section.
//
// Months are calendar months; the Australian financial year runs July–June.
// `invoice_date` and the P&L month are already dates, so they bucket as they
// are; "today" is a Melbourne date (lib/date.ts) worked out by the caller.

export const COUNTED_SALE_STATUSES = ["AUTHORISED", "PAID"] as const;
export const NOT_SPLIT = "";
export const NOT_SPLIT_LABEL = "Not split";

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

// ── Periods ──────────────────────────────────────────────────────────────────

/** "yyyy-mm" of a date or date-time string's own calendar date (no time-zone shift). */
export function monthOf(date: string | null | undefined): string | null {
  return date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : null;
}

/** The month `n` months after `month` ("yyyy-mm"); negative goes back. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Every month from `from` to `to`, inclusive, oldest first ("yyyy-mm"). */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** The calendar year a financial year STARTS in (July): 2026-07 … 2027-06 → 2026. */
export function fyStartYear(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return m >= 7 ? y : y - 1;
}

/** "FY 2026–27". */
export function fyLabel(startYear: number): string {
  return `FY ${startYear}–${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export interface Period {
  key: "last12" | "fytd" | "lastFy";
  label: string;
  from: string; // yyyy-mm, inclusive
  to: string; // yyyy-mm, inclusive
}

export interface ReportPeriods {
  /** The last 12 months, oldest first, ending with this month (part month). */
  months: string[];
  periods: Period[];
  /** The earliest month any column needs. */
  earliest: string;
}

/** The report's columns for a Melbourne `today` ("yyyy-mm-dd"). */
export function reportPeriods(today: string): ReportPeriods {
  const now = today.slice(0, 7);
  const months = monthsBetween(addMonths(now, -11), now);
  const fy = fyStartYear(now);
  const periods: Period[] = [
    { key: "last12", label: "Last 12 months", from: months[0], to: now },
    { key: "fytd", label: `${fyLabel(fy)} to date`, from: `${fy}-07`, to: now },
    { key: "lastFy", label: fyLabel(fy - 1), from: `${fy - 1}-07`, to: `${fy}-06` },
  ];
  const earliest = [months[0], ...periods.map((p) => p.from)].sort()[0];
  return { months, periods, earliest };
}

const inPeriod = (month: string, p: { from: string; to: string }) => month >= p.from && month <= p.to;

// ── Turnover ─────────────────────────────────────────────────────────────────

export interface XeroSale {
  xero_invoice_id: string;
  type: string;
  status: string;
  invoice_date: string | null;
  sub_total: number | string | null;
}

/** +1 for a sales invoice, −1 for a sales credit note, 0 for anything that isn't turnover. */
export function saleSign(sale: Pick<XeroSale, "type" | "status">): 1 | -1 | 0 {
  if (!(COUNTED_SALE_STATUSES as readonly string[]).includes(String(sale.status).toUpperCase())) return 0;
  const t = String(sale.type).toUpperCase();
  if (t === "ACCREC") return 1;
  if (t === "ACCRECCREDIT") return -1;
  return 0;
}

/** Turnover ex GST per month. Undated or uncounted rows are left out. */
export function turnoverByMonth(sales: readonly XeroSale[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sales) {
    const sign = saleSign(s);
    const month = monthOf(s.invoice_date);
    if (!sign || !month) continue;
    out.set(month, (out.get(month) ?? 0) + sign * num(s.sub_total));
  }
  for (const [k, v] of out) out.set(k, round2(v));
  return out;
}

/** The sum of a month map over a period. */
export function sumPeriod(byMonth: Map<string, number>, p: { from: string; to: string }): number {
  let total = 0;
  for (const [month, v] of byMonth) if (inPeriod(month, p)) total += v;
  return round2(total);
}

// ── Turnover by company cost centre ──────────────────────────────────────────

/** An app invoice that went to Xero: what ties a Xero invoice to a job and PO. */
export interface AppInvoiceLink {
  xero_invoice_id: string;
  job_id: string | null;
  customer_po: string | null;
}

export interface PoRef {
  id: string;
  job_id: string;
  po_number: string | null;
}

export interface PoLineRef {
  po_id: string;
  cost_centre_id: string | null;
  allocated_amount: number | string | null;
}

const poKey = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * How one invoice's value is shared across company cost centres: the lines of
 * the PO named on it (Customer PO), else of every PO on its job, weighted by
 * allocated amount. A line with no company cost centre carries its share to
 * "Not split". No job, no PO lines or nothing allocated → all "Not split".
 * Shares add up to 1.
 */
export function splitShares(
  link: Pick<AppInvoiceLink, "job_id" | "customer_po"> | null,
  posByJob: Map<string, PoRef[]>,
  linesByPo: Map<string, PoLineRef[]>
): Map<string, number> {
  const all = new Map([[NOT_SPLIT, 1]]);
  if (!link?.job_id) return all;
  const pos = posByJob.get(link.job_id) ?? [];
  const named = link.customer_po ? pos.filter((p) => poKey(p.po_number) === poKey(link.customer_po)) : [];
  const weigh = (list: PoRef[]) => {
    const w = new Map<string, number>();
    let total = 0;
    for (const po of list)
      for (const l of linesByPo.get(po.id) ?? []) {
        const amount = num(l.allocated_amount);
        if (amount <= 0) continue;
        const key = l.cost_centre_id ?? NOT_SPLIT;
        w.set(key, (w.get(key) ?? 0) + amount);
        total += amount;
      }
    if (total <= 0) return null;
    for (const [k, v] of w) w.set(k, v / total);
    return w;
  };
  return (named.length > 0 ? weigh(named) : null) ?? weigh(pos) ?? all;
}

/** Turnover per company cost centre id ("" = Not split) per month. */
export function turnoverByCostCentre(
  sales: readonly XeroSale[],
  links: readonly AppInvoiceLink[],
  pos: readonly PoRef[],
  lines: readonly PoLineRef[]
): Map<string, Map<string, number>> {
  const linkById = new Map(links.map((l) => [l.xero_invoice_id, l]));
  const posByJob = new Map<string, PoRef[]>();
  for (const p of pos) posByJob.set(p.job_id, [...(posByJob.get(p.job_id) ?? []), p]);
  const linesByPo = new Map<string, PoLineRef[]>();
  for (const l of lines) linesByPo.set(l.po_id, [...(linesByPo.get(l.po_id) ?? []), l]);

  const out = new Map<string, Map<string, number>>();
  for (const s of sales) {
    const sign = saleSign(s);
    const month = monthOf(s.invoice_date);
    if (!sign || !month) continue;
    const value = sign * num(s.sub_total);
    for (const [centre, share] of splitShares(linkById.get(s.xero_invoice_id) ?? null, posByJob, linesByPo)) {
      const m = out.get(centre) ?? new Map<string, number>();
      m.set(month, (m.get(month) ?? 0) + value * share);
      out.set(centre, m);
    }
  }
  for (const m of out.values()) for (const [k, v] of m) m.set(k, round2(v));
  return out;
}

export interface CentreRow {
  id: string; // "" = Not split
  name: string;
  byMonth: Map<string, number>;
}

/** Cost-centre rows in the company list's order, unknown ids by name, "Not split" last; empty rows dropped. */
export function centreRows(
  byCentre: Map<string, Map<string, number>>,
  centres: readonly { id: string; name: string; sort_order?: number | null }[]
): CentreRow[] {
  const order = [...centres].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));
  const rows: CentreRow[] = [];
  for (const c of order) {
    const m = byCentre.get(c.id);
    if (m && [...m.values()].some((v) => v !== 0)) rows.push({ id: c.id, name: c.name, byMonth: m });
  }
  for (const [id, m] of byCentre) {
    if (id === NOT_SPLIT || order.some((c) => c.id === id)) continue;
    if ([...m.values()].some((v) => v !== 0)) rows.push({ id, name: "Retired cost centre", byMonth: m });
  }
  const rest = byCentre.get(NOT_SPLIT);
  if (rest && [...rest.values()].some((v) => v !== 0)) rows.push({ id: NOT_SPLIT, name: NOT_SPLIT_LABEL, byMonth: rest });
  return rows;
}

// ── Profit & loss ────────────────────────────────────────────────────────────

export interface PlLine {
  month: string; // yyyy-mm-01
  section: string;
  account_name: string;
  amount: number | string | null;
}

export type PlGroup = "income" | "cost_of_sales" | "other_income" | "expenses";

export const PL_GROUP_LABELS: Record<PlGroup, string> = {
  income: "Income",
  cost_of_sales: "Cost of sales",
  other_income: "Other income",
  expenses: "Operating expenses",
};

/**
 * Which part of the P&L a Xero section is. Xero titles them "Income" /
 * "Trading Income", "Less Cost of Sales", "Plus Other Income", "Less
 * Operating Expenses"; anything unrecognised is treated as an expense.
 */
export function plGroup(section: string): PlGroup {
  const s = section.toLowerCase();
  if (/cost of sales|cost of goods|direct cost/.test(s)) return "cost_of_sales";
  if (/other income/.test(s)) return "other_income";
  if (/income|revenue|sales/.test(s)) return "income";
  return "expenses";
}

export interface PlFigures {
  income: number;
  costOfSales: number;
  grossProfit: number;
  /** Gross profit ÷ income, %, one decimal; null with no income. */
  grossMarginPct: number | null;
  otherIncome: number;
  expenses: number;
  netProfit: number;
}

function figures(sums: Record<PlGroup, number>): PlFigures {
  const income = round2(sums.income);
  const costOfSales = round2(sums.cost_of_sales);
  const grossProfit = round2(income - costOfSales);
  const otherIncome = round2(sums.other_income);
  const expenses = round2(sums.expenses);
  return {
    income,
    costOfSales,
    grossProfit,
    grossMarginPct: income > 0 ? Math.round((grossProfit / income) * 1000) / 10 : null,
    otherIncome,
    expenses,
    netProfit: round2(grossProfit + otherIncome - expenses),
  };
}

const zero = (): Record<PlGroup, number> => ({ income: 0, cost_of_sales: 0, other_income: 0, expenses: 0 });

/** The P&L for a span of months (inclusive). */
export function plFor(lines: readonly PlLine[], p: { from: string; to: string }): PlFigures {
  const sums = zero();
  for (const l of lines) {
    const month = monthOf(l.month);
    if (month && inPeriod(month, p)) sums[plGroup(l.section)] += num(l.amount);
  }
  return figures(sums);
}

/** True when the mirror has any P&L line in the span. */
export function hasPl(lines: readonly PlLine[], p: { from: string; to: string }): boolean {
  return lines.some((l) => {
    const month = monthOf(l.month);
    return !!month && inPeriod(month, p);
  });
}

export interface PlAccountRow {
  account: string;
  /** Amount per month key (yyyy-mm). */
  byMonth: Map<string, number>;
}

export interface PlSectionRows {
  section: string;
  group: PlGroup;
  accounts: PlAccountRow[];
  byMonth: Map<string, number>;
}

/** Account lines grouped by Xero section, in P&L order (income, cost of sales, other income, expenses), A–Z within. */
export function plSections(lines: readonly PlLine[]): PlSectionRows[] {
  const sections = new Map<string, PlSectionRows>();
  for (const l of lines) {
    const month = monthOf(l.month);
    if (!month) continue;
    const s: PlSectionRows = sections.get(l.section) ?? { section: l.section, group: plGroup(l.section), accounts: [], byMonth: new Map() };
    let a = s.accounts.find((x) => x.account === l.account_name);
    if (!a) {
      a = { account: l.account_name, byMonth: new Map() };
      s.accounts.push(a);
    }
    a.byMonth.set(month, round2((a.byMonth.get(month) ?? 0) + num(l.amount)));
    s.byMonth.set(month, round2((s.byMonth.get(month) ?? 0) + num(l.amount)));
    sections.set(l.section, s);
  }
  const rank: Record<PlGroup, number> = { income: 0, cost_of_sales: 1, other_income: 2, expenses: 3 };
  return [...sections.values()]
    .map((s) => ({ ...s, accounts: s.accounts.sort((a, b) => a.account.localeCompare(b.account)) }))
    .sort((a, b) => rank[a.group] - rank[b.group] || a.section.localeCompare(b.section));
}

// ── CSV ──────────────────────────────────────────────────────────────────────

const csvCell = (v: string | number | null) => {
  const s = v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface TurnoverCsvInput {
  months: string[];
  periods: Period[];
  turnover: Map<string, number>;
  centres: CentreRow[] | null;
  pl: readonly PlLine[];
  plAvailable: boolean;
}

/** One row per month, then one per period: turnover, its split, and the P&L. Amounts ex GST. */
export function turnoverCsv(input: TurnoverCsvInput): string {
  const centres = input.centres ?? [];
  const header = [
    "Period",
    "Turnover ex GST",
    ...centres.map((c) => `Turnover — ${c.name}`),
    ...(input.plAvailable ? ["Income", "Cost of sales", "Gross profit", "Gross margin %", "Other income", "Operating expenses", "Net profit"] : []),
  ];
  const row = (label: string, p: { from: string; to: string }) => {
    const pl = plFor(input.pl, p);
    return [
      label,
      sumPeriod(input.turnover, p),
      ...centres.map((c) => sumPeriod(c.byMonth, p)),
      ...(input.plAvailable
        ? [pl.income, pl.costOfSales, pl.grossProfit, pl.grossMarginPct, pl.otherIncome, pl.expenses, pl.netProfit]
        : []),
    ];
  };
  const rows = [
    header,
    ...input.months.map((m) => row(m, { from: m, to: m })),
    ...input.periods.map((p) => row(p.label, p)),
  ];
  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
