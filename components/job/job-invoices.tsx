"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { formatInvoiceNumber } from "@/lib/utils";
import { invoiceStatusColors } from "@/lib/badge-colors";
import {
  INVOICE_EVENT_SELECT,
  invoiceLogSummary,
  isMissingEventsTable,
  toInvoiceEvents,
  type InvoiceEvent,
} from "@/lib/invoice-events";
import { InvoiceLogList } from "@/components/invoice/invoice-log";
import { loadCreditsForInvoices } from "@/lib/credit-notes-read";
import { formatCreditNumber, invoiceNet, type CreditNoteRow } from "@/lib/credit-notes";

interface JobInvoiceRow {
  id: string;
  invoice_number: number | null;
  title: string;
  status: string;
  total: number | null;
  xero_invoice_id: string | null;
  created_at: string | null;
}

/**
 * The job's invoices and whether each has been sent (Justin, 1 Dec 2026:
 * "a Log tab under the job … so we know if an invoice has been sent, like
 * Simpro"). Office/admin only — the tab is only offered to them, and RLS
 * returns no invoices or log rows to anyone else. Reads as the signed-in
 * user in the browser, like the PO tab.
 */
export function JobInvoices({ jobId }: { jobId: string }) {
  const [invoices, setInvoices] = useState<JobInvoiceRow[] | null>(null);
  const [events, setEvents] = useState<Map<string, InvoiceEvent[]> | null>(new Map());
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Credit notes to the builder (0139, a draft until applied); none until it is applied.
  const [credits, setCredits] = useState<CreditNoteRow[]>([]);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data, error: invError } = await supabase
        .from("invoices")
        .select("id, invoice_number, title, status, total, xero_invoice_id, created_at")
        .eq("job_id", jobId)
        .order("created_at", { ascending: false });
      if (cancelled) return;
      if (invError) {
        console.error("job invoices: read failed", invError.code ?? invError);
        setError(true);
        return;
      }
      const rows = (data ?? []) as JobInvoiceRow[];
      setInvoices(rows);
      if (rows.length === 0) return;
      void loadCreditsForInvoices(supabase, rows.map((r) => r.id)).then((c) => {
        if (!cancelled) setCredits(c ?? []);
      });
      const { data: ev, error: evError } = await supabase
        .from("invoice_events")
        .select(INVOICE_EVENT_SELECT)
        .in("invoice_id", rows.map((r) => r.id))
        .order("created_at", { ascending: false })
        .limit(1000);
      if (cancelled) return;
      if (evError) {
        if (!isMissingEventsTable(evError)) console.error("job invoices: log read failed", evError.code ?? evError);
        setEvents(null);
        return;
      }
      const byInvoice = new Map<string, InvoiceEvent[]>();
      for (const e of toInvoiceEvents(ev)) {
        byInvoice.set(e.invoice_id, [...(byInvoice.get(e.invoice_id) ?? []), e]);
      }
      setEvents(byInvoice);
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="p-6 space-y-4 max-w-4xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-base font-semibold text-slate-900">Invoices</h2>
        <Link prefetch={false} href={`/dashboard/invoices/new?job_id=${jobId}`}>
          <Button size="sm" variant="outline" className="gap-1.5"><Plus className="w-3.5 h-3.5" />New invoice</Button>
        </Link>
      </div>

      {error ? (
        <p className="text-sm text-red-600">The job&apos;s invoices couldn&apos;t be loaded. Refresh to try again.</p>
      ) : invoices === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : invoices.length === 0 ? (
        <p className="text-sm text-slate-400">No invoices on this job yet.</p>
      ) : (
        invoices.map((inv) => {
          const log = events?.get(inv.id) ?? [];
          const summary = invoiceLogSummary(log, inv);
          const isOpen = open.has(inv.id);
          const mine = credits.filter((c) => c.invoice_id === inv.id);
          const net = invoiceNet(inv, mine);
          return (
            <Card key={inv.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <Link prefetch={false} href={`/dashboard/invoices/${inv.id}`} className="font-medium text-slate-900 hover:underline break-words">
                      {inv.invoice_number != null ? formatInvoiceNumber(inv.invoice_number) : "Invoice"} — {inv.title}
                    </Link>
                    <p className="text-sm text-slate-600 break-words">{summary.join(" · ") || "—"}</p>
                    {mine.length > 0 && (
                      <p className="text-sm text-red-700 break-words">
                        Credited −${net.credited.toFixed(2)} ({mine.map((c) => `${formatCreditNumber(c.credit_number)}${c.status === "void" ? " void" : ""}`).join(", ")}) · now ${net.net.toFixed(2)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-medium">${Number(inv.total ?? 0).toFixed(2)}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${invoiceStatusColors[inv.status] ?? ""}`}>{inv.status}</span>
                  </div>
                </div>
                {events === null ? (
                  <p className="text-xs text-slate-400">The invoice log isn&apos;t switched on yet.</p>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => toggle(inv.id)}
                      className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                      aria-expanded={isOpen}
                    >
                      {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      Log ({log.length})
                    </button>
                    {isOpen && <InvoiceLogList events={log} />}
                  </>
                )}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
