export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { lastSyncedLabel, loadXeroPaymentsLastSynced } from "@/lib/last-synced";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Plus, AlertCircle } from "lucide-react";
import Link from "next/link";
import { InvoiceList } from "@/components/invoice/invoice-list";
import { INVOICE_LIST_COLUMNS, INVOICE_PAGE_SIZE, type InvoiceListRow } from "@/lib/invoice-list";
import { OwedToUs } from "@/components/invoice/owed-to-us";
import { OWED_STATUSES, summarizeOwed, type OwedInvoice } from "@/lib/invoice-payments";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { ClearReadyButton } from "@/components/invoice/clear-ready-button";
import { InvoiceSearchBar } from "@/components/invoice/invoice-search-bar";
import { applyInvoiceFilter, isFiltered, parseStatusFilter, resolveInvoiceSearch } from "@/lib/invoice-search";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 200);
  const status = parseStatusFilter(params.status);
  const supabase = await createClient();
  // Builders and job numbers in the box are looked up first (as the viewer),
  // then the list is read with the resulting filter.
  const search = await resolveInvoiceSearch(supabase, q, status);
  if (search.error) console.error("invoices page: search lookup failed");
  const filtered = isFiltered(search.filter);
  const [{ data: invoices, count: invoiceCount, error: listError }, allCount, { data: readyJobs }, { data: unbilledVariations }, owedRes, xeroSyncedAt] = await Promise.all([
    // First page only, with the total for the header. Every invoice with every
    // column used to load here; the rest now come 50 at a time via Load more
    // (components/invoice/invoice-list.tsx, same columns and order).
    applyInvoiceFilter(supabase.from("invoices").select(INVOICE_LIST_COLUMNS, { count: "exact" }), search.filter)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, INVOICE_PAGE_SIZE - 1),
    // The header's total when a search is narrowing the list.
    filtered ? supabase.from("invoices").select("id", { count: "exact", head: true }) : null,
    supabase.from("jobs").select("id, job_number, title, customer_id, customers(name)").eq("ready_to_invoice", true).order("updated_at", { ascending: false }),
    // Catches the case ready_to_invoice can't: a job that already got its
    // first invoice, then had a variation approved later. Nothing else
    // resets ready_to_invoice back to true for that, so without this
    // separate query it would silently never surface anywhere.
    supabase
      .from("job_variations")
      .select("id, total_amount, jobs(id, job_number, title, customer_id, customers(name))")
      .in("status", ["approved", "auto_approved"])
      .is("invoice_id", null),
    // Every invoice still waiting on money, for "Owed to us". Bounded by what
    // is unpaid, not by history, so it stays small as invoices accumulate.
    supabase
      .from("invoices")
      .select("id, invoice_number, title, total, amount_paid, due_date, status, customers(name)")
      .in("status", OWED_STATUSES),
    loadXeroPaymentsLastSynced(supabase),
  ]);
  const xeroSynced = lastSyncedLabel(xeroSyncedAt);

  if (listError) console.error("invoices page: list unavailable", listError);
  if (owedRes.error) console.error("invoices page: owed summary unavailable", owedRes.error);
  const owed = owedRes.error ? null : summarizeOwed((owedRes.data ?? []) as unknown as OwedInvoice[], dateKeyInBusinessTZ(new Date()));

  // Merge both sources into one queue, keyed by job, so a job needing its
  // very first invoice and a job with a leftover unbilled variation both
  // show up in the same place with no risk of falling through the cracks.
  const queue = new Map<string, any>();
  for (const job of readyJobs ?? []) {
    queue.set(job.id, { ...job, needsFirstInvoice: true, variationsTotal: 0, variationsCount: 0 });
  }
  for (const v of unbilledVariations ?? []) {
    const job = (v as any).jobs;
    if (!job) continue;
    const existing = queue.get(job.id) ?? { ...job, needsFirstInvoice: false, variationsTotal: 0, variationsCount: 0 };
    existing.variationsTotal += Number(v.total_amount) || 0;
    existing.variationsCount += 1;
    queue.set(job.id, existing);
  }
  const matchCount = invoiceCount ?? invoices?.length ?? 0;
  const totalInvoices = filtered ? (allCount?.count ?? matchCount) : matchCount;
  const invoiceQueue = Array.from(queue.values()).sort((a, b) => (b.needsFirstInvoice ? 1 : 0) - (a.needsFirstInvoice ? 1 : 0));

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Invoices</h1>
          <p className="text-slate-500 text-sm mt-1">
            {filtered ? `${matchCount} of ${totalInvoices} invoices` : `${totalInvoices} total invoices`}
          </p>
          {xeroSynced && <p className="text-xs text-slate-400 mt-0.5">Xero payments · {xeroSynced}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Link href="/dashboard/invoices/credit-notes">
            <Button variant="outline">Credit notes</Button>
          </Link>
          <Link href="/dashboard/invoices/new">
            <Button className="gap-2"><Plus className="w-4 h-4" />New Invoice</Button>
          </Link>
        </div>
      </div>

      <InvoiceSearchBar initialQuery={q} status={status} />

      {/* Ready to Invoice queue — every job that either never got an
          invoice, or has an approved variation still sitting unbilled,
          lands here so nothing gets missed. */}
      {/* Hidden while searching, so the results sit right under the box. */}
      {!filtered && invoiceQueue.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/50">
          <div className="flex items-center gap-2 px-6 py-4 border-b border-amber-100">
            <AlertCircle className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-amber-800">Ready to Invoice ({invoiceQueue.length})</h2>
          </div>
          <CardContent className="p-0">
            <div className="divide-y divide-amber-100">
              {invoiceQueue.map((job: any) => (
                <div key={job.id} className="flex items-center justify-between px-6 py-3 gap-3">
                  <div className="min-w-0">
                    <Link prefetch={false} href={`/dashboard/jobs/${job.id}`} className="block text-sm font-medium text-slate-800 truncate hover:underline hover:text-blue-700">
                      #{job.job_number} — {job.title}
                    </Link>
                    <p className="text-xs text-slate-500">{job.customers?.name}</p>
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      {job.needsFirstInvoice && (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">No invoice yet</span>
                      )}
                      {job.variationsCount > 0 && (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">
                          {job.variationsCount} unbilled variation{job.variationsCount === 1 ? "" : "s"} · ${job.variationsTotal.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                    <Link prefetch={false} href={`/dashboard/jobs/${job.id}`}>
                      <Button size="sm" variant="outline" className="h-9 text-sm">Open job</Button>
                    </Link>
                    {job.needsFirstInvoice && (
                      <ClearReadyButton jobId={job.id} jobNumber={job.job_number} variationsCount={job.variationsCount} />
                    )}
                    <Link prefetch={false} href={`/dashboard/invoices/new?job_id=${job.id}&customer_id=${job.customer_id}&title=${encodeURIComponent(job.title)}`}>
                      <Button size="sm" className="gap-1.5 h-9 text-sm">
                        <Plus className="w-3.5 h-3.5" />Create Invoice
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {!filtered && owed && <OwedToUs summary={owed} />}

      {listError && <p className="text-sm text-red-500">Couldn&apos;t load invoices. Refresh to try again.</p>}
      <InvoiceList
        key={`${q}|${status}`}
        initialInvoices={(invoices ?? []) as InvoiceListRow[]}
        total={matchCount}
        filter={search.filter}
      />
    </div>
  );
}
