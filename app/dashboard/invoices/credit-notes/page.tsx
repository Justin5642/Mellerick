export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent } from "@/components/ui/card";
import { dateKeyInBusinessTZ, formatDate } from "@/lib/date";
import { formatInvoiceNumber } from "@/lib/utils";
import { billingName } from "@/lib/customer-billing";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import {
  CREDIT_NOTE_COLUMNS,
  CREDIT_REASON_LABELS,
  CREDIT_REASONS,
  creditMatches,
  creditPeriodTotals,
  creditReasonLabel,
  formatCreditNumber,
  isMissingCreditNotes,
  parseCreditListFilter,
  type CreditNoteRow,
} from "@/lib/credit-notes";

// Invoices → Credit notes (0139, a draft until applied). Every credit note to a
// builder in one place: number, date, builder, the invoice and job it's
// against, the PO, why, what was taken off, emailed / in Xero / void, and the
// amount — with totals for this month, this financial year and all time.
// Office/admin (RLS returns nothing to anyone else), read as the viewer.

type Search = { status?: string; reason?: string; q?: string };

const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function CreditNotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const viewer = await getViewer();
  const role = viewer?.profile?.role;
  if (role !== "admin" && role !== "office") {
    return <div className="p-6 text-sm text-slate-500">Credit notes are for the office.</div>;
  }
  const filter = parseCreditListFilter(await searchParams);
  const supabase = await createClient();

  const res = await fetchAllRows<CreditNoteRow>((count) =>
    supabase
      .from("invoice_credit_notes")
      .select(CREDIT_NOTE_COLUMNS, count)
      .order("issued_on", { ascending: false })
      .order("credit_number", { ascending: false }) as any
  );
  if (!res.ok) {
    const missing = isMissingCreditNotes({ code: res.code });
    if (!missing) console.error("credit notes list: read failed", res.code ?? res.error);
    return (
      <div className="p-6 space-y-4">
        <Header />
        <p className="text-sm text-slate-500">
          {missing ? "Credit notes aren't switched on yet." : "The credit notes couldn't be loaded. Refresh to try again."}
        </p>
      </div>
    );
  }
  const all = res.rows;

  // Invoices, builders and jobs for the rows (ids chunked).
  const invoiceIds = [...new Set(all.map((c) => c.invoice_id))];
  const jobIds = [...new Set(all.map((c) => c.job_id).filter((x): x is string => !!x))];
  const invoices = new Map<string, { invoice_number: number; customers: { name: string; company: string | null } | null }>();
  const jobs = new Map<string, { job_number: number | null; title: string | null }>();
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const { data } = await supabase
      .from("invoices")
      .select("id, invoice_number, customers(name, company)")
      .in("id", invoiceIds.slice(i, i + 100));
    for (const r of (data ?? []) as any[]) {
      invoices.set(r.id, { invoice_number: r.invoice_number, customers: Array.isArray(r.customers) ? r.customers[0] : r.customers });
    }
  }
  for (let i = 0; i < jobIds.length; i += 100) {
    const { data } = await supabase.from("jobs").select("id, job_number, title").in("id", jobIds.slice(i, i + 100));
    for (const r of (data ?? []) as any[]) jobs.set(r.id, { job_number: r.job_number, title: r.title });
  }
  // Emailed? From the invoice log (0127) — a missing or failed read shows "not emailed".
  const emailed = new Set<string>();
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const { data } = await supabase
      .from("invoice_events")
      .select("detail")
      .eq("kind", "credit_note_emailed")
      .in("invoice_id", invoiceIds.slice(i, i + 100));
    for (const r of (data ?? []) as { detail: { credit_note_id?: string } | null }[]) {
      if (r.detail?.credit_note_id) emailed.add(r.detail.credit_note_id);
    }
  }

  const todayKey = dateKeyInBusinessTZ(new Date());
  const totals = creditPeriodTotals(all, todayKey);
  const rows = all.filter((c) => {
    if (filter.status !== "all" && c.status !== filter.status) return false;
    if (filter.reason && c.reason !== filter.reason) return false;
    const inv = invoices.get(c.invoice_id);
    return creditMatches(c, { invoiceNumber: inv?.invoice_number, builder: inv?.customers ? billingName(inv.customers) : null }, filter.q);
  });

  const href = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const next = { status: filter.status, reason: filter.reason ?? "", q: filter.q, ...patch };
    if (next.status && next.status !== "all") p.set("status", next.status);
    if (next.reason) p.set("reason", next.reason);
    if (next.q) p.set("q", next.q);
    const s = p.toString();
    return `/dashboard/invoices/credit-notes${s ? `?${s}` : ""}`;
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${active ? "border-blue-500 bg-blue-50 font-medium text-blue-900" : "border-slate-200 hover:bg-slate-50"}`;

  return (
    <div className="p-6 space-y-5">
      <Header />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: "This month", t: totals.thisMonth },
          { label: "This financial year", t: totals.thisFy },
          { label: "All time", t: totals.all },
        ].map(({ label, t }) => (
          <Card key={label}>
            <CardContent className="p-4">
              <p className="text-xs text-slate-500">{label}</p>
              <p className="text-lg font-semibold text-red-600">−{money(t.total)}</p>
              <p className="text-xs text-slate-500">{t.count} credit note{t.count === 1 ? "" : "s"} · {money(t.subtotal)} ex GST</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <form className="flex flex-wrap items-center gap-2" action="/dashboard/invoices/credit-notes">
        {filter.status !== "all" && <input type="hidden" name="status" value={filter.status} />}
        {filter.reason && <input type="hidden" name="reason" value={filter.reason} />}
        <input
          name="q"
          defaultValue={filter.q}
          placeholder="CN number, invoice number, builder, PO…"
          className="h-10 w-full max-w-sm rounded-md border px-3 text-sm"
          aria-label="Search credit notes"
        />
        <button type="submit" className="h-10 rounded-md border px-4 text-sm hover:bg-slate-50">Search</button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Link href={href({ status: "all" })} className={chip(filter.status === "all")}>All</Link>
        <Link href={href({ status: "issued" })} className={chip(filter.status === "issued")}>Issued</Link>
        <Link href={href({ status: "void" })} className={chip(filter.status === "void")}>Void</Link>
        <span className="mx-1 border-l" />
        <Link href={href({ reason: "" })} className={chip(!filter.reason)}>Any reason</Link>
        {CREDIT_REASONS.map((r) => (
          <Link key={r} href={href({ reason: r })} className={chip(filter.reason === r)}>{CREDIT_REASON_LABELS[r]}</Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">
          {all.length === 0
            ? "No credit notes yet. Issue one from the invoice it's against (Credit notes card)."
            : "No credit notes match."}
        </p>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-slate-500">
                  <th className="px-4 py-3 font-medium">Credit note</th>
                  <th className="px-4 py-3 font-medium">Builder</th>
                  <th className="px-4 py-3 font-medium">Against</th>
                  <th className="px-4 py-3 font-medium">Why</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((c) => {
                  const inv = invoices.get(c.invoice_id);
                  const job = c.job_id ? jobs.get(c.job_id) : null;
                  const isVoid = c.status === "void";
                  return (
                    <tr key={c.id} className={isVoid ? "text-slate-400" : ""}>
                      <td className="px-4 py-3 align-top">
                        <Link prefetch={false} href={`/dashboard/invoices/${c.invoice_id}#credit-notes`} className={`font-medium hover:underline ${isVoid ? "line-through" : "text-slate-900"}`}>
                          {formatCreditNumber(c.credit_number)}
                        </Link>
                        <p className="text-xs text-slate-500">{formatDate(c.issued_on)}</p>
                      </td>
                      <td className="px-4 py-3 align-top">{inv?.customers ? billingName(inv.customers) : "—"}</td>
                      <td className="px-4 py-3 align-top">
                        <Link prefetch={false} href={`/dashboard/invoices/${c.invoice_id}`} className="hover:underline">
                          {inv ? formatInvoiceNumber(inv.invoice_number) : "Invoice"}
                        </Link>
                        {job && c.job_id && (
                          <p className="text-xs">
                            <Link prefetch={false} href={`/dashboard/jobs/${c.job_id}`} className="text-slate-500 hover:underline">
                              Job #{job.job_number}{job.title ? ` ${job.title}` : ""}
                            </Link>
                          </p>
                        )}
                        {c.po_number && <p className="text-xs text-slate-500">PO {c.po_number}</p>}
                      </td>
                      <td className="px-4 py-3 align-top max-w-md">
                        <p className="font-medium">{creditReasonLabel(c.reason)}</p>
                        <p className="text-xs text-slate-500 line-clamp-2">{c.description}</p>
                      </td>
                      <td className="px-4 py-3 align-top text-xs">
                        {isVoid ? (
                          <span className="text-red-700" title={c.void_reason ?? undefined}>Void</span>
                        ) : (
                          <span className="space-y-0.5 block">
                            <span className={`block ${emailed.has(c.id) ? "text-green-700" : "text-amber-700"}`}>{emailed.has(c.id) ? "Emailed" : "Not emailed"}</span>
                            <span className={`block ${c.xero_credit_note_id ? "text-green-700" : "text-slate-500"}`}>
                              {c.xero_credit_note_id ? `In Xero${c.xero_allocated ? " · applied" : ""}` : "Not in Xero"}
                            </span>
                          </span>
                        )}
                      </td>
                      <td className={`px-4 py-3 align-top text-right font-medium ${isVoid ? "line-through" : "text-red-600"}`}>
                        −{money(Number(c.total))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Header() {
  return (
    <div>
      <Link href="/dashboard/invoices" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Invoices
      </Link>
      <h1 className="mt-1 text-2xl font-bold text-slate-900">Credit notes</h1>
      <p className="text-sm text-slate-500">Credits given to builders when they take something off their PO after it was invoiced.</p>
    </div>
  );
}
