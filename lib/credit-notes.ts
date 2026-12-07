// Credit notes to builders (Justin, 7 Dec 2026; migration 0139, a draft until
// applied): when a builder takes something off their PO after we've invoiced
// it, the office issues a credit note against that invoice — numbered CN-1001
// on, with why, what was taken off, the lines, and (optionally) the builder
// PO's value lowered by the same amount. Office/admin only: money.
//
// Pure rules shared by the dialog, the routes, the PDF and the lists. The
// database works the amounts out again (issue_invoice_credit_note) — these
// match it to the cent so the dialog shows what will be saved.

export const CREDIT_REASONS = ["po_item_removed", "scope_reduced", "price_adjustment", "other"] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];

export const CREDIT_REASON_LABELS: Record<CreditReason, string> = {
  po_item_removed: "Builder took it off their PO",
  scope_reduced: "Scope reduced",
  price_adjustment: "Price adjustment",
  other: "Other",
};

export const CREDIT_DESCRIPTION_MAX = 2000;
export const CREDIT_LINES_MAX = 100;

export type CreditStatus = "issued" | "void";

export interface CreditNoteRow {
  id: string;
  credit_number: number;
  invoice_id: string;
  job_id: string | null;
  purchase_order_id: string | null;
  customer_id: string | null;
  po_number: string | null;
  reason: string;
  description: string;
  issued_on: string;
  subtotal: number | string;
  tax_amount: number | string;
  total: number | string;
  status: CreditStatus | string;
  void_reason: string | null;
  voided_at: string | null;
  po_value_before: number | string | null;
  po_value_after: number | string | null;
  xero_credit_note_id: string | null;
  xero_credit_note_number: string | null;
  xero_allocated: boolean | null;
  created_at: string;
}

export interface CreditNoteLineRow {
  id: string;
  sort_order: number;
  name: string;
  description: string | null;
  quantity: number | string;
  unit_price: number | string;
  amount: number | string;
}

/** Columns read for a credit note — named, never `*`. */
export const CREDIT_NOTE_COLUMNS =
  "id, credit_number, invoice_id, job_id, purchase_order_id, customer_id, po_number, reason, description, issued_on, " +
  "subtotal, tax_amount, total, status, void_reason, voided_at, po_value_before, po_value_after, " +
  "xero_credit_note_id, xero_credit_note_number, xero_allocated, created_at";
export const CREDIT_NOTE_LINE_COLUMNS = "id, sort_order, name, description, quantity, unit_price, amount";

export function isCreditReason(v: unknown): v is CreditReason {
  return typeof v === "string" && (CREDIT_REASONS as readonly string[]).includes(v);
}

export function creditReasonLabel(reason: string): string {
  return isCreditReason(reason) ? CREDIT_REASON_LABELS[reason] : "Credit";
}

/** "CN-1001". */
export function formatCreditNumber(n: number | string | null | undefined): string {
  return n == null || n === "" ? "CN-—" : `CN-${n}`;
}

const cents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => c / 100;

/** As Postgres's round(q * p, 2). */
export function lineAmount(quantity: number, unitPrice: number): number {
  // Whole numbers only: quantity to 3 places, price to the cent.
  const q = Math.round(quantity * 1000);
  const p = Math.round(unitPrice * 100);
  const c = (q * p) / 1000;
  return fromCents(c < 0 ? -Math.round(-c) : Math.round(c));
}

export interface CreditLineDraft {
  name: string;
  description: string;
  quantity: string;
  unit_price: string;
  po_cost_center_id?: string | null;
}

export interface CreditLine {
  name: string;
  description: string | null;
  quantity: number;
  unit_price: number;
  po_cost_center_id: string | null;
}

export interface CreditTotals {
  subtotal: number;
  tax: number;
  total: number;
}

/**
 * The credit's amounts. GST as on the invoice: none when the invoice had none,
 * else its rate (10% unless it says otherwise) on the subtotal.
 */
export function creditTotals(
  lines: { quantity: number; unit_price: number }[],
  invoice: { tax_amount?: number | string | null; tax_rate?: number | string | null }
): CreditTotals {
  const subCents = lines.reduce((s, l) => s + cents(lineAmount(l.quantity, l.unit_price)), 0);
  const rate = Number(invoice.tax_rate ?? 10);
  const gstOn = Number(invoice.tax_amount ?? 0) !== 0;
  const taxCents = gstOn ? Math.round((subCents * (Number.isFinite(rate) ? rate : 10)) / 100) : 0;
  return { subtotal: fromCents(subCents), tax: fromCents(taxCents), total: fromCents(subCents + taxCents) };
}

/** Credit notes that count: everything but void ones. */
export function liveCredits<T extends { status: string }>(credits: T[]): T[] {
  return credits.filter((c) => c.status !== "void");
}

export interface CreditSums {
  subtotal: number;
  total: number;
  count: number;
}

export function sumCredits(credits: { status: string; subtotal: number | string; total: number | string }[]): CreditSums {
  const live = liveCredits(credits);
  return {
    subtotal: fromCents(live.reduce((s, c) => s + cents(Number(c.subtotal) || 0), 0)),
    total: fromCents(live.reduce((s, c) => s + cents(Number(c.total) || 0), 0)),
    count: live.length,
  };
}

/** How much more can be credited on this invoice, ex GST. */
export function creditRoom(invoiceSubtotal: number | string | null | undefined, credits: { status: string; subtotal: number | string; total: number | string }[]): number {
  return Math.max(0, fromCents(cents(Number(invoiceSubtotal) || 0) - cents(sumCredits(credits).subtotal)));
}

export interface InvoiceNet {
  /** The invoice as issued, inc GST. */
  invoiced: number;
  /** Credit notes, inc GST. */
  credited: number;
  /** Invoiced − credited. */
  net: number;
  paid: number;
  /** What the builder still owes after credits and payments (never below 0). */
  owing: number;
  /** Paid more than the net — money to give back or hold on account. */
  overpaid: number;
}

/** The invoice's figures once credit notes are taken off. Display only. */
export function invoiceNet(
  invoice: { total?: number | string | null; amount_paid?: number | string | null },
  credits: { status: string; subtotal: number | string; total: number | string }[]
): InvoiceNet {
  const invoicedC = cents(Number(invoice.total) || 0);
  const creditedC = cents(sumCredits(credits).total);
  const paidC = cents(Number(invoice.amount_paid) || 0);
  const netC = invoicedC - creditedC;
  return {
    invoiced: fromCents(invoicedC),
    credited: fromCents(creditedC),
    net: fromCents(netC),
    paid: fromCents(paidC),
    owing: fromCents(Math.max(0, netC - paidC)),
    overpaid: fromCents(Math.max(0, paidC - netC)),
  };
}

export type CreditValidation =
  | { ok: true; reason: CreditReason; description: string; lines: CreditLine[] }
  | { ok: false; error: string };

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v.trim());
  return NaN;
}

/** The dialog and the route both check with this; the words are shown as they are. */
export function validateCreditNote(input: { reason: unknown; description: unknown; lines: unknown }): CreditValidation {
  if (!isCreditReason(input.reason)) return { ok: false, error: "Pick why the builder is getting a credit." };
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!description) return { ok: false, error: "Say what was taken off — it prints on the credit note." };
  if (description.length > CREDIT_DESCRIPTION_MAX) {
    return { ok: false, error: `Keep the description under ${CREDIT_DESCRIPTION_MAX} characters.` };
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) return { ok: false, error: "Add at least one line to credit." };
  if (input.lines.length > CREDIT_LINES_MAX) return { ok: false, error: `Keep it to ${CREDIT_LINES_MAX} lines or fewer.` };
  const lines: CreditLine[] = [];
  for (const raw of input.lines as Record<string, unknown>[]) {
    const name = typeof raw?.name === "string" ? raw.name.trim() : "";
    if (!name) return { ok: false, error: "Every line needs a name." };
    if (name.length > 500) return { ok: false, error: "Keep each line's name under 500 characters." };
    const quantity = num(raw.quantity);
    const unitPrice = num(raw.unit_price);
    if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, error: `Give "${name}" a quantity above 0.` };
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return { ok: false, error: `Give "${name}" a price.` };
    const descRaw = typeof raw.description === "string" ? raw.description.trim() : "";
    const cc = typeof raw.po_cost_center_id === "string" && raw.po_cost_center_id ? raw.po_cost_center_id : null;
    lines.push({
      name,
      description: descRaw ? descRaw.slice(0, 2000) : null,
      quantity: Math.round(quantity * 1000) / 1000,
      unit_price: Math.round(unitPrice * 100) / 100,
      po_cost_center_id: cc,
    });
  }
  if (lines.every((l) => lineAmount(l.quantity, l.unit_price) === 0)) return { ok: false, error: "The credit must be more than $0." };
  return { ok: true, reason: input.reason, description, lines };
}

/** Starting lines: the invoice's own items, nothing ticked. */
export function draftsFromInvoiceItems(
  items: { name: string; description?: string | null; quantity: number | string; unit_price: number | string }[]
): CreditLineDraft[] {
  return items.map((i) => ({
    name: i.name,
    description: i.description ?? "",
    quantity: String(Number(i.quantity)),
    unit_price: Number(i.unit_price).toFixed(2),
  }));
}

/** The database's refusals (0139) → what the office reads. Anything else → null. */
const SQL_SENTENCES: Record<string, string> = {
  MJ150: "That's more than is left to credit on this invoice.",
  MJ151: "This invoice hasn't been sent — change the invoice instead of crediting it.",
  MJ152: "This invoice is cancelled, so it can't be credited.",
  MJ153: "That purchase order isn't on this invoice's job.",
  MJ154: "Only the office can issue credit notes.",
  MJ155: "Something was missing from the credit note. Check the lines and try again.",
  MJ156: "Say why the credit note is void.",
  MJ157: "A credit note can't be changed once issued — void it and issue a new one.",
  MJ158: "That invoice was not found.",
};

export function creditNoteSqlSentence(code: string | null | undefined): string | null {
  return code ? SQL_SENTENCES[code] ?? null : null;
}

/** A missing 0139 table or function (0139 is a draft until applied). */
export function isMissingCreditNotes(error: { code?: string | null } | null | undefined): boolean {
  const c = error?.code ?? "";
  return c === "42P01" || c === "PGRST205" || c === "42883" || c === "PGRST202";
}

export const CREDIT_NOT_SWITCHED_ON = "Credit notes aren't switched on yet — the database update (0139) needs applying first.";

/** File name for the PDF. */
export function creditNoteFileName(n: number | string): string {
  return `credit-note-CN-${n}.pdf`;
}

/** One line for a list: "CN-1004 · Builder took it off their PO · −$275.55". */
export function creditSummary(c: Pick<CreditNoteRow, "credit_number" | "reason" | "total" | "status">): string {
  const amount = `−$${(Number(c.total) || 0).toFixed(2)}`;
  return `${formatCreditNumber(c.credit_number)} · ${creditReasonLabel(c.reason)} · ${amount}${c.status === "void" ? " (void)" : ""}`;
}

export interface CreditPeriodTotals {
  thisMonth: CreditSums;
  thisFy: CreditSums;
  all: CreditSums;
}

/**
 * Live credits (inc and ex GST) this month, this financial year (July–June)
 * and all time, by issue date. `todayKey` is Melbourne's YYYY-MM-DD.
 */
export function creditPeriodTotals(
  credits: { status: string; issued_on: string; subtotal: number | string; total: number | string }[],
  todayKey: string
): CreditPeriodTotals {
  const month = todayKey.slice(0, 7);
  const y = Number(todayKey.slice(0, 4));
  const m = Number(todayKey.slice(5, 7));
  const fyStart = `${m >= 7 ? y : y - 1}-07-01`;
  return {
    thisMonth: sumCredits(credits.filter((c) => c.issued_on.slice(0, 7) === month)),
    thisFy: sumCredits(credits.filter((c) => c.issued_on >= fyStart && c.issued_on <= todayKey)),
    all: sumCredits(credits),
  };
}

/** The list page's filters, from the query string. */
export interface CreditListFilter {
  status: "all" | CreditStatus;
  reason: CreditReason | null;
  /** A CN number, an invoice number, or words in the builder's name / PO / description. */
  q: string;
}

export function parseCreditListFilter(params: { status?: string; reason?: string; q?: string }): CreditListFilter {
  const status = params.status === "issued" || params.status === "void" ? params.status : "all";
  return {
    status,
    reason: isCreditReason(params.reason) ? params.reason : null,
    q: (params.q ?? "").trim().slice(0, 100),
  };
}

/** Does this credit note match the search words? Every word must match something. */
export function creditMatches(
  c: { credit_number: number | string; po_number: string | null; description: string },
  extra: { invoiceNumber?: number | string | null; builder?: string | null },
  q: string
): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = [
    `cn-${c.credit_number}`,
    String(c.credit_number),
    c.po_number ?? "",
    c.description,
    extra.invoiceNumber != null ? `inv-${extra.invoiceNumber} ${extra.invoiceNumber}` : "",
    extra.builder ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return words.every((w) => hay.includes(w.replace(/^#/, "")));
}
