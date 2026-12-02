// Invoice search for the web Invoices page, run in the database. Each word of
// the box must match something on the invoice: its title, the builder's PO
// (customer_po), the contact / supervisor (0127), the builder (customer name
// or company — resolved to customer ids first), or, for a number, the invoice
// number ("INV-0123", "#123", "123") or the job number. Several words narrow
// the search ("luxton 827" = Luxton invoices with 827 somewhere).
//
// The resolved filter is plain data, so the server page and the list's
// "Load more" in the browser apply exactly the same filter.

import { customerSearchTokens } from "@/lib/customer-search";

export const INVOICE_STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "draft", label: "Draft" },
  { value: "paid", label: "Paid" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export type InvoiceStatusFilter = (typeof INVOICE_STATUS_FILTERS)[number]["value"];

export function parseStatusFilter(s: string | null | undefined): InvoiceStatusFilter {
  return INVOICE_STATUS_FILTERS.some((f) => f.value === s) ? (s as InvoiceStatusFilter) : "all";
}

/** The statuses a filter keeps; null = every status. */
export function statusesFor(filter: InvoiceStatusFilter): string[] | null {
  switch (filter) {
    case "unpaid":
      return ["sent", "overdue"];
    case "draft":
      return ["draft"];
    case "paid":
      return ["paid"];
    case "cancelled":
      return ["cancelled"];
    default:
      return null;
  }
}

/** A word that is an invoice or job number: "INV-0123", "inv123", "#123", "0123". */
export function numberInToken(token: string): number | null {
  const m = /^(?:inv-?|#)?0*(\d{1,9})$/i.exec(token.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Words of the box, at most 6 (each costs a lookup). */
export function invoiceSearchTokens(q: string): string[] {
  return customerSearchTokens(q).slice(0, 6);
}

/** Whether a word is worth looking up as a builder name (not a bare number, ≥ 2 characters). */
export function searchesCustomers(token: string): boolean {
  return token.length >= 2 && numberInToken(token) === null;
}

export type InvoiceFilter = {
  /** One PostgREST or() string per word; chained or() calls are AND-ed. */
  or: string[];
  statuses: string[] | null;
};

/** The or() for one word, given the customers and jobs it was resolved to. */
export function tokenFilter(token: string, customerIds: string[], jobIds: string[]): string {
  const parts = [`title.ilike.%${token}%`, `customer_po.ilike.%${token}%`, `contact_name.ilike.%${token}%`];
  const n = numberInToken(token);
  if (n !== null) parts.push(`invoice_number.eq.${n}`);
  if (customerIds.length) parts.push(`customer_id.in.(${customerIds.join(",")})`);
  if (jobIds.length) parts.push(`job_id.in.(${jobIds.join(",")})`);
  return parts.join(",");
}

export const MAX_CUSTOMERS_PER_WORD = 100;

type Lookup = { data: { id: string }[] | null; error: unknown };

// Minimal shape of the Supabase client used here, so tests can fake it.
type SearchClient = {
  from(table: "customers" | "jobs"): any;
};

/** Resolve the box into a filter: builders and job numbers looked up as the caller (RLS). */
export async function resolveInvoiceSearch(
  supabase: SearchClient,
  q: string,
  status: InvoiceStatusFilter,
): Promise<{ filter: InvoiceFilter; error: boolean }> {
  const tokens = invoiceSearchTokens(q);
  let error = false;
  const or = await Promise.all(
    tokens.map(async (t) => {
      const [customers, jobs] = await Promise.all([
        searchesCustomers(t)
          ? (supabase
              .from("customers")
              .select("id")
              .or(`name.ilike.%${t}%,company.ilike.%${t}%`)
              .limit(MAX_CUSTOMERS_PER_WORD) as Promise<Lookup>)
          : Promise.resolve<Lookup>({ data: [], error: null }),
        numberInToken(t) !== null
          ? (supabase.from("jobs").select("id").eq("job_number", numberInToken(t)).limit(20) as Promise<Lookup>)
          : Promise.resolve<Lookup>({ data: [], error: null }),
      ]);
      if (customers.error || jobs.error) error = true;
      return tokenFilter(
        t,
        (customers.data ?? []).map((r) => r.id),
        (jobs.data ?? []).map((r) => r.id),
      );
    }),
  );
  return { filter: { or, statuses: statusesFor(status) }, error };
}

/** Apply a resolved filter to an invoices query. */
export function applyInvoiceFilter<Q extends { or(f: string): Q; in(c: string, v: string[]): Q }>(
  query: Q,
  filter: InvoiceFilter,
): Q {
  let out = query;
  for (const f of filter.or) out = out.or(f);
  if (filter.statuses) out = out.in("status", filter.statuses);
  return out;
}

export function isFiltered(filter: InvoiceFilter): boolean {
  return filter.or.length > 0 || filter.statuses !== null;
}
