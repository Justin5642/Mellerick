// A minus amount is a credit note, not an invoice (Emma, 11 Dec 2026: "I have
// just put in the -200 amount, and it then creates a tax invoice … make it
// automatic when a - amount is put in"). New / Edit Invoice refuse to save an
// invoice whose subtotal is below zero and offer, instead, a credit note on
// one of the job's issued invoices: the link opens that invoice with the
// credit note dialog already holding the amount (ex GST) and what it's for.
// Pure — no I/O.

export interface CreditTargetRef {
  id: string;
  invoice_number: string | number | null;
  subtotal: number | string | null;
  status: string | null;
  /** Live credit notes against it, ex GST (lib/credit-notes-read.ts withCredited). */
  credited?: number | string | null;
}

export interface CreditTarget {
  id: string;
  invoice_number: string | number | null;
  /** What is left to credit on it, ex GST. */
  room: number;
}

const cents = (n: number) => Math.round(n * 100);

/** True when the lines add up to less than nothing — a credit, not an invoice. */
export function isNegativeInvoice(subtotal: number): boolean {
  return cents(subtotal) < 0;
}

/**
 * The invoices a credit note could go on: issued (not a draft, not
 * cancelled), positive, with something left to credit. Newest number first.
 * `excludeId` leaves out the invoice being edited.
 */
export function creditTargets(invoices: CreditTargetRef[], excludeId?: string): CreditTarget[] {
  return invoices
    .filter((i) => i.id !== excludeId && i.status !== "draft" && i.status !== "cancelled")
    .map((i) => ({
      id: i.id,
      invoice_number: i.invoice_number,
      room: Math.max(0, (cents(Number(i.subtotal) || 0) - cents(Number(i.credited) || 0)) / 100),
    }))
    .filter((t) => t.room > 0)
    .sort((a, b) => Number(b.invoice_number ?? 0) - Number(a.invoice_number ?? 0));
}

/** The link that opens an invoice with its credit note dialog filled in. */
export function creditNoteHref(invoiceId: string, amountExGst: number, description: string): string {
  const q = new URLSearchParams({ credit: Math.abs(cents(amountExGst) / 100).toFixed(2) });
  const d = description.trim().slice(0, 200);
  if (d) q.set("credit_desc", d);
  return `/dashboard/invoices/${invoiceId}?${q.toString()}#credit-notes`;
}

export interface CreditPrefill {
  amount: number;
  description: string;
}

/** Read `?credit=200&credit_desc=…` back. null when absent or not a positive amount. */
export function parseCreditPrefill(credit: string | null, desc: string | null): CreditPrefill | null {
  if (!credit) return null;
  const n = Number(credit);
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return null;
  return { amount: cents(n) / 100, description: (desc ?? "").trim().slice(0, 200) };
}

/** What the invoice form says, and why it won't save. */
export const NEGATIVE_INVOICE_MESSAGE =
  "This adds up to less than $0 — that's a credit note, not an invoice. Credit the invoice it reduces instead:";

export const NO_CREDIT_TARGET_MESSAGE =
  "There's no sent invoice on this job to credit yet. Send the invoice first, then open it and press Issue credit note.";

export const NO_JOB_CREDIT_MESSAGE =
  "Open the invoice this reduces (Invoices → search) and press Issue credit note.";
