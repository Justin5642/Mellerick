import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import type { AppInvoiceLink, PlLine, PoLineRef, PoRef, XeroSale } from "@/lib/turnover-report";

// Reads for Reports → Turnover & profit, as the CALLER (the Xero mirror,
// invoices, POs and PO lines are office/admin by RLS). Named columns, paged
// past PostgREST's 1000-row cap, `.in()` in chunks of 100.

const CHUNK = 100;

export interface SyncStatus {
  entity: string;
  last_run_at: string | null;
  last_error: string | null;
}

export type TurnoverLoad =
  | {
      ok: true;
      sales: XeroSale[];
      pl: PlLine[];
      sync: SyncStatus[];
      /** Null when the cost-centre split couldn't be read (turnover still shows). */
      split: { links: AppInvoiceLink[]; pos: PoRef[]; lines: PoLineRef[]; centres: { id: string; name: string; sort_order: number | null }[] } | null;
    }
  | { ok: false; missing: boolean };

export const isMissingTable = (code?: string, message?: string) =>
  code === "42P01" || code === "PGRST205" || /does not exist|schema cache/i.test(message ?? "");

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

async function readSplit(supabase: SupabaseClient, saleIds: Set<string>) {
  const [links, centres] = await Promise.all([
    fetchAllRows<AppInvoiceLink>((c) =>
      supabase.from("invoices").select("xero_invoice_id, job_id, customer_po", c).not("xero_invoice_id", "is", null).order("id")
    ),
    supabase.from("cost_centres").select("id, name, sort_order").order("sort_order"),
  ]);
  if (!links.ok || centres.error) return null;
  const used = links.rows.filter((l) => saleIds.has(l.xero_invoice_id));
  const jobIds = [...new Set(used.map((l) => l.job_id).filter((x): x is string => !!x))];

  const pos: PoRef[] = [];
  for (const ids of chunks(jobIds)) {
    const r = await fetchAllRows<PoRef>((c) => supabase.from("purchase_orders").select("id, job_id, po_number", c).in("job_id", ids).order("id"));
    if (!r.ok) return null;
    pos.push(...r.rows);
  }
  const lines: PoLineRef[] = [];
  for (const ids of chunks(pos.map((p) => p.id))) {
    const r = await fetchAllRows<PoLineRef>((c) =>
      supabase.from("po_cost_centers").select("po_id, cost_centre_id, allocated_amount", c).in("po_id", ids).order("id")
    );
    if (!r.ok) return null;
    lines.push(...r.rows);
  }
  return { links: used, pos, lines, centres: (centres.data ?? []) as { id: string; name: string; sort_order: number | null }[] };
}

/** Everything the page needs from `earliest` ("yyyy-mm") on. */
export async function loadTurnoverReport(supabase: SupabaseClient, earliest: string): Promise<TurnoverLoad> {
  const from = `${earliest}-01`;
  const [sales, pl, sync] = await Promise.all([
    fetchAllRows<XeroSale>((c) =>
      supabase
        .from("xero_invoices")
        .select("xero_invoice_id, type, status, invoice_date, sub_total", c)
        .in("type", ["ACCREC", "ACCRECCREDIT"])
        .in("status", ["AUTHORISED", "PAID"])
        .gte("invoice_date", from)
        .order("xero_invoice_id")
    ),
    fetchAllRows<PlLine>((c) =>
      supabase.from("xero_pl_monthly").select("month, section, account_name, amount", c).gte("month", from).order("month").order("section").order("account_name")
    ),
    supabase.from("xero_sync_state").select("entity, last_run_at, last_error"),
  ]);
  for (const r of [sales, pl]) {
    if (!r.ok) {
      console.error("turnover report read failed:", r.code, r.error);
      return { ok: false, missing: isMissingTable(r.code, r.error) };
    }
  }
  if (!sales.ok || !pl.ok) return { ok: false, missing: false };

  let split: Awaited<ReturnType<typeof readSplit>> = null;
  try {
    split = await readSplit(supabase, new Set(sales.rows.map((s) => s.xero_invoice_id)));
  } catch (err) {
    console.error("turnover report split read failed:", (err as { message?: string })?.message ?? err);
  }
  return {
    ok: true,
    sales: sales.rows,
    pl: pl.rows,
    sync: ((sync.data ?? []) as SyncStatus[]),
    split,
  };
}
