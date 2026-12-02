// Supplier bills for ONE job (the job page's "Supplier bills" tab, office/admin).
//
// Justin, 2 Dec 2026: "a tab … on the job so we can click on the supplier
// [bills] that we need to marry up to that job … rather than trying to marry
// them up from the toolbar" (Reports → Unallocated bills / Supplier POs).
//
// Two sources, both already in the database:
//   - Xero supplier bills (the 0105 mirror) that no job claims yet — assigned
//     through the existing 0106 allocation (`POST /api/xero/bills/[id]/allocate`);
//   - emailed supplier invoices waiting for review (0124) — put on one of this
//     job's supplier POs, or added as a job expense, through the existing
//     `POST /api/gmail/invoices/[id]`.
// This file only decides which bills look like this job's, and the search.

export interface JobRefs {
  jobNumber: number;
  /** Our supplier PO numbers on the job ("PO-1001"). */
  supplierPos: string[];
  /** Builder PO numbers on the job (jobs.customer_po, purchase_orders.po_number). */
  builderPos: string[];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const digitsOf = (po: string) => po.match(/(\d+)\s*$/)?.[1] ?? null;
/** A builder PO worth matching on: 4+ characters, not just our own job number pattern. */
const usableBuilderPo = (po: string) => po.trim().length >= 4;

/**
 * Why a piece of free text (a Xero reference, an invoice number, a PO or job
 * reference read off a PDF) looks like this job's — or null.
 *   - our supplier PO: "PO-1001", "PO 1001", "po#1001";
 *   - the job number: "Job 2542", "JOB-2542", "#2542", a bare "2542", or a
 *     builder-style "2542-1";
 *   - a builder PO number printed whole (case-blind).
 */
export function matchReason(text: string | null | undefined, refs: JobRefs): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  for (const po of refs.supplierPos) {
    const d = digitsOf(po);
    if (d && new RegExp(`\\bPO\\s*[#:-]?\\s*${d}\\b`, "i").test(t)) return `quotes ${po.toUpperCase()}`;
  }
  const n = String(refs.jobNumber);
  if (
    new RegExp(`\\b(?:job|jb|j)\\s*(?:no\\.?|number)?\\s*[#:-]?\\s*${n}\\b`, "i").test(t) ||
    new RegExp(`(?:^|\\s)#\\s*${n}\\b`).test(t) ||
    new RegExp(`^\\s*${n}\\s*$`).test(t) ||
    new RegExp(`(?:^|[^\\d])${n}\\s*[-/]\\s*\\d{1,3}(?![\\d])`).test(t)
  ) {
    return `quotes job #${n}`;
  }
  for (const po of refs.builderPos) {
    if (!usableBuilderPo(po)) continue;
    if (new RegExp(`(?:^|[^A-Za-z0-9])${esc(po.trim())}(?![A-Za-z0-9])`, "i").test(t)) return `quotes builder PO ${po.trim()}`;
  }
  return null;
}

/** The first reason any of the texts gives. */
export function firstReason(texts: (string | null | undefined)[], refs: JobRefs): string | null {
  for (const t of texts) {
    const r = matchReason(t, refs);
    if (r) return r;
  }
  return null;
}

/**
 * Search box: every word must match the supplier, invoice number or
 * reference; a number with cents (or a $) also matches the ex-GST amount
 * within 50c.
 */
export function matchesSearch(
  q: string,
  bill: { contact?: string | null; invoiceNumber?: string | null; reference?: string | null; amount?: number | null },
): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const hay = [bill.contact, bill.invoiceNumber, bill.reference].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => {
    const money = w.replace(/[$,]/g, "");
    if (/^\d+(\.\d{1,2})?$/.test(money) && (w.includes("$") || w.includes(".")) && bill.amount != null) {
      if (Math.abs(Number(money) - Number(bill.amount)) <= 0.5) return true;
    }
    return hay.includes(w);
  });
}

export const SEARCH_LIMIT = 30;
