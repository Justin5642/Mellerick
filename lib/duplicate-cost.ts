// Duplicate-cost warning (UX audit, Dec 2026). One supplier invoice typed in
// both as a job Expense and on a supplier PO counts twice in the Job Ledger
// (HANDOVER "Known overlap"). The Expenses form now warns — never blocks —
// when what's being typed looks like an invoice already recorded on one of the
// job's supplier POs:
//   * same supplier (loose: case, punctuation and "Pty Ltd" ignored, either
//     name containing the other) AND same invoice number, or
//   * the same amount ex GST (to the cent) as a PO's recorded invoice.
// Office/admin only: vendor_orders is office-only by RLS, so a technician's
// page never has any to compare against.

export interface RecordedPoInvoice {
  po_number: string | null;
  vendor_name: string | null;
  invoice_number: string | null;
  amount: number | string | null;
  status?: string | null;
}

export interface ExpenseDraft {
  supplier_name: string;
  invoice_number: string;
  amount: string | number;
}

export interface DuplicateCostMatch {
  poNumber: string | null;
  reason: "invoice" | "amount";
}

const STOP = /\b(pty|ltd|limited|the|and|co|inc|group|australia|aust)\b/g;

/** "Reece Pty Ltd" → "reece". */
export function supplierKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/&/g, " and ").replace(STOP, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

export function sameSupplier(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = supplierKey(a);
  const y = supplierKey(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

const invoiceKey = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const cents = (v: string | number | null | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

/** The supplier PO invoices this expense looks like, strongest match first. */
export function duplicateCostMatches(draft: ExpenseDraft, orders: readonly RecordedPoInvoice[]): DuplicateCostMatch[] {
  const inv = invoiceKey(draft.invoice_number);
  const amt = cents(draft.amount);
  const out: DuplicateCostMatch[] = [];
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    if (!o.invoice_number && o.amount == null) continue;
    if (inv && invoiceKey(o.invoice_number) === inv && sameSupplier(draft.supplier_name, o.vendor_name)) {
      out.push({ poNumber: o.po_number, reason: "invoice" });
    } else if (amt != null && cents(o.amount) === amt) {
      out.push({ poNumber: o.po_number, reason: "amount" });
    }
  }
  return out.sort((a, b) => (a.reason === b.reason ? 0 : a.reason === "invoice" ? -1 : 1));
}

/** One sentence for the form. */
export function duplicateCostWarning(matches: readonly DuplicateCostMatch[]): string | null {
  if (matches.length === 0) return null;
  const m = matches[0];
  const po = m.poNumber ?? "a supplier PO";
  return m.reason === "invoice"
    ? `This invoice is already recorded on ${po}. Saving it here too will count the cost twice.`
    : `${po} already has a supplier invoice for this amount. Check it isn't the same bill before saving.`;
}
