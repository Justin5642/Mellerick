"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FileText, Loader2, Search, Undo2 } from "lucide-react";
import { formatDate } from "@/lib/date";
import { userMessage } from "@/lib/user-message";

// The job's "Supplier bills" tab (office/admin): marry supplier bills to THIS
// job without leaving it (Justin, 2 Dec 2026). Data from
// GET /api/jobs/[id]/supplier-bills; actions through the existing routes —
// Xero bills: POST/DELETE /api/xero/bills/[id]/allocate; emailed invoices:
// POST /api/gmail/invoices/[id] (assign to a PO / expense / dismiss).

interface XeroBill {
  id: string;
  supplier: string | null;
  invoiceNumber: string | null;
  reference: string | null;
  date: string | null;
  amount: number;
  status: string;
  referenced: boolean;
  reason: string | null;
}
interface EmailedBill {
  id: string;
  kind: string | null;
  fileName: string | null;
  supplier: string | null;
  invoiceNumber: string | null;
  date: string | null;
  amount: number | null;
  refs: string[];
  reviewReason: string | null;
  fileUrl: string | null;
  reason: string | null;
}
interface Data {
  jobNumber: number;
  openOrders: { poNumber: string; supplier: string | null }[];
  xeroReady: boolean;
  emailReady: boolean;
  assigned: XeroBill[];
  suggested: XeroBill[];
  emailed: EmailedBill[];
  results: { xero: XeroBill[]; emailed: EmailedBill[] } | null;
}

const money = (n: number | null | undefined) =>
  n == null ? "—" : `$${Number(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string | null) => (d ? formatDate(d, { day: "numeric", month: "short", year: "numeric" }) : "no date");

export function JobSupplierBills({ jobId }: { jobId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [searched, setSearched] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    async (query: string) => {
      try {
        const res = await fetch(`/api/jobs/${jobId}/supplier-bills${query ? `?q=${encodeURIComponent(query)}` : ""}`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "Could not load the supplier bills.");
        setData(body as Data);
        setError(null);
      } catch (e) {
        setError(userMessage(e, "Could not load the supplier bills."));
      }
    },
    [jobId],
  );

  useEffect(() => {
    void load("");
  }, [load]);

  async function act(key: string, url: string, init: RequestInit, done: string) {
    setBusy(key);
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "That didn't work.");
      toast.success(done);
      await load(searched);
    } catch (e) {
      toast.error(userMessage(e, "That didn't work."));
    }
    setBusy(null);
  }

  const assignXero = (b: XeroBill) =>
    act(b.id, `/api/xero/bills/${b.id}/allocate`, { method: "POST", body: JSON.stringify({ kind: "job", jobNumber: data!.jobNumber }) }, `Bill ${b.invoiceNumber ?? ""} put on job #${data!.jobNumber}`);
  const undoXero = (b: XeroBill) => act(b.id, `/api/xero/bills/${b.id}/allocate`, { method: "DELETE" }, "Taken off this job");
  const emailAction = (b: EmailedBill, body: Record<string, unknown>, done: string) =>
    act(b.id, `/api/gmail/invoices/${b.id}`, { method: "POST", body: JSON.stringify(body) }, done);

  if (error && !data) {
    return (
      <div className="p-6">
        <p className="text-sm text-red-600">{error}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => void load(searched)}>Try again</Button>
      </div>
    );
  }
  if (!data) {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading supplier bills…
      </p>
    );
  }

  const xeroRow = (b: XeroBill, mode: "assigned" | "offer") => (
    <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-slate-800">
          {b.supplier ?? "Supplier"} <span className="font-mono text-slate-500">{b.invoiceNumber ?? ""}</span>
        </p>
        <p className="text-xs text-slate-500">
          {day(b.date)}
          {b.reference ? ` · Ref: ${b.reference}` : ""}
          {b.reason ? <span className="text-emerald-700"> · {b.reason}</span> : null}
          {mode === "offer" && b.referenced ? " · reference not yet confirmed" : ""}
        </p>
      </div>
      <span className="font-semibold text-slate-800">{money(b.amount)}</span>
      {mode === "assigned" ? (
        <Button variant="ghost" size="sm" className="gap-1" disabled={busy === b.id} onClick={() => void undoXero(b)}>
          <Undo2 className="h-3.5 w-3.5" /> Take off this job
        </Button>
      ) : (
        <Button size="sm" disabled={busy === b.id} onClick={() => void assignXero(b)}>
          {busy === b.id ? "Saving…" : "Put on this job"}
        </Button>
      )}
    </li>
  );

  const emailRow = (b: EmailedBill) => (
    <li key={b.id} className="space-y-1.5 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-slate-800">
            {b.supplier ?? "Supplier"} <span className="font-mono text-slate-500">{b.invoiceNumber ?? ""}</span>
            {b.kind && b.kind !== "invoice" ? <span className="ml-1 text-xs text-amber-700">({b.kind.replace("_", " ")})</span> : null}
          </p>
          <p className="text-xs text-slate-500">
            {day(b.date)}
            {b.refs.length ? ` · Refs: ${b.refs.join(", ")}` : ""}
            {b.reason ? <span className="text-emerald-700"> · {b.reason}</span> : null}
          </p>
          {b.reviewReason && <p className="text-xs text-slate-500">{b.reviewReason}</p>}
        </div>
        <span className="font-semibold text-slate-800">{money(b.amount)}</span>
        {b.fileUrl && (
          <a href={b.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline">
            <FileText className="h-3.5 w-3.5" /> View
          </a>
        )}
      </div>
      {b.kind === "invoice" || b.kind == null ? (
        <div className="flex flex-wrap items-center gap-2">
          {data.openOrders.length > 0 && (
            <select
              aria-label="Put on supplier PO"
              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
              disabled={busy === b.id}
              defaultValue=""
              onChange={(e) => {
                const po = e.target.value;
                if (po) void emailAction(b, { action: "assign", poNumber: po }, `Put on ${po}`);
              }}
            >
              <option value="" disabled>Put on supplier PO…</option>
              {data.openOrders.map((o) => (
                <option key={o.poNumber} value={o.poNumber}>{o.poNumber}{o.supplier ? ` · ${o.supplier}` : ""}</option>
              ))}
            </select>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            disabled={busy === b.id}
            onClick={() => void emailAction(b, { action: "expense", jobId }, `Added as an expense on job #${data.jobNumber}`)}
          >
            Add as job expense
          </Button>
          <Button variant="ghost" size="sm" className="h-8 text-xs text-slate-500" disabled={busy === b.id} onClick={() => void emailAction(b, { action: "dismiss" }, "Dismissed")}>
            Not a bill — dismiss
          </Button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Deal with this one on the Supplier POs page.</p>
      )}
    </li>
  );

  const offers = data.suggested;
  return (
    <div className="max-w-4xl space-y-4 p-6">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Find a bill for job #{data.jobNumber}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSearched(q.trim());
              void load(q.trim());
            }}
          >
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Supplier, invoice number, reference or $ amount" maxLength={100} />
            <Button type="submit" variant="outline" className="gap-1.5"><Search className="h-4 w-4" />Search</Button>
          </form>
          <p className="text-xs text-slate-500">
            Searches Xero bills no job has yet (last 24 months) and emailed invoices waiting for review.
          </p>
          {data.results && (
            <div className="space-y-2">
              {data.results.xero.length === 0 && data.results.emailed.length === 0 ? (
                <p className="text-sm text-slate-500">Nothing found for &quot;{searched}&quot;.</p>
              ) : (
                <>
                  {data.results.xero.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-500">Xero bills</p>
                      <ul className="divide-y">{data.results.xero.map((b) => xeroRow(b, "offer"))}</ul>
                    </div>
                  )}
                  {data.results.emailed.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-500">Emailed invoices</p>
                      <ul className="divide-y">{data.results.emailed.map(emailRow)}</ul>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Bills that look like this job&apos;s</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-slate-500">
            They quote this job&apos;s number, one of its supplier POs or its builder PO, and no job has them yet.
          </p>
          {data.emailReady && data.emailed.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Emailed invoices waiting for review</p>
              <ul className="divide-y">{data.emailed.map(emailRow)}</ul>
            </div>
          )}
          {data.xeroReady && offers.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Xero bills</p>
              <ul className="divide-y">{offers.map((b) => xeroRow(b, "offer"))}</ul>
            </div>
          )}
          {(!data.xeroReady || offers.length === 0) && (!data.emailReady || data.emailed.length === 0) && (
            <p className="text-sm text-slate-500">None right now — use the search above to find one.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Xero bills on this job</CardTitle>
        </CardHeader>
        <CardContent>
          {!data.xeroReady ? (
            <p className="text-sm text-slate-500">The Xero copy isn&apos;t set up yet.</p>
          ) : data.assigned.length === 0 ? (
            <p className="text-sm text-slate-500">None put on this job from Xero yet. Bills made from this job&apos;s supplier POs are on the Purchase Orders tab.</p>
          ) : (
            <>
              <ul className="divide-y">{data.assigned.map((b) => xeroRow(b, "assigned"))}</ul>
              <p className="mt-2 text-right text-sm font-semibold text-slate-800">
                Total {money(data.assigned.reduce((s, b) => s + b.amount, 0))} ex GST
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
