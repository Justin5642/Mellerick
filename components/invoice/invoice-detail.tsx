"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { KeyboardSafeDialogContent } from "@/components/ui/keyboard-safe-dialog";
import { ArrowLeft, Send, CheckCircle2, ExternalLink, Pencil, FileDown, Trash2 } from "lucide-react";
import Link from "next/link";
import { formatDate } from "@/lib/date";
import { formatInvoiceNumber } from "@/lib/utils";
import { invoiceStatusColors } from "@/lib/badge-colors";
import { DeleteInvoiceDialog } from "./delete-invoice-dialog";
import { InvoicePayments, type InvoicePayment } from "./invoice-payments";
import type { JobSite } from "@/lib/job-site";
import { invoiceProgress } from "@/lib/progress-claim";
import type { JobReportRequest } from "@/lib/job-report";
import { JobReportOptions } from "./job-report-options";
import { billingName, invoiceAttention } from "@/lib/customer-billing";
import type { InvoiceEvent } from "@/lib/invoice-events";
import { InvoiceLogList } from "./invoice-log";
import { billingAddressLines } from "@/lib/customer-address";
import { InvoiceAttachmentsField, fileToBase64, type PickedAttachment } from "./invoice-attachments-field";
import { formatBytes, MAX_ATTACHMENT_TOTAL_BYTES } from "@/lib/invoice-attachments";
import { InvoiceHours } from "./invoice-hours";
import { pushedMessage, pushFailedMessage, pushToXeroLabel, unpricedPushConfirm } from "@/lib/invoice-actions";
import { ADMIN_ONLY_HINT } from "@/lib/admin-only";
import { userMessage } from "@/lib/user-message";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";
import { InvoiceCreditNotes } from "./invoice-credit-notes";
import type { CreditPo } from "./credit-note-dialog";
import type { CreditNoteLineRow, CreditNoteRow } from "@/lib/credit-notes";

interface Props {
  invoice: any;
  jobSite: JobSite | null;
  xeroConnected: boolean;
  /** Push / Update in Xero is admin only (the route is requireAdmin). Default true for older callers. */
  canPushXero?: boolean;
  /** null when the invoice_payments table is not in this database yet. */
  payments: InvoicePayment[] | null;
  /** customers.billing_address (0114, drafted — null until it is applied). */
  billingAddress?: string | null;
  /** The invoice log (0127, drafted); null when it isn't switched on yet. */
  events?: InvoiceEvent[] | null;
  /** Credit notes to the builder (0139, a draft until applied); null = not switched on. */
  credits?: CreditNoteRow[] | null;
  creditLines?: Record<string, CreditNoteLineRow[]>;
  jobPos?: CreditPo[];
}

export function InvoiceDetail({ invoice, jobSite, xeroConnected, canPushXero = true, payments, billingAddress = null, events = null, credits = null, creditLines = {}, jobPos = [] }: Props) {
  const router = useRouter();
  const attention = invoiceAttention(invoice.customers, invoice.contact_name);
  const progress = invoiceProgress(invoice);
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState(!!invoice.xero_invoice_id);
  const [sending, setSending] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendTo, setSendTo] = useState(invoice.customers?.email ?? "");
  const [sendMessage, setSendMessage] = useState("");
  // Files dropped onto the Send dialog, emailed with the invoice.
  const [attachments, setAttachments] = useState<PickedAttachment[]>([]);
  const [status, setStatus] = useState(invoice.status);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // "Include job report and photos" (invoices linked to a job only). The
  // panel mounts on first tick and stays mounted while the dialog is open, so
  // unticking and re-ticking keeps the office's edits.
  const [includeReport, setIncludeReport] = useState(false);
  const [reportShown, setReportShown] = useState(false);
  const [reportSelection, setReportSelection] = useState<JobReportRequest | null>(null);
  const onReportChange = useCallback((sel: JobReportRequest | null) => setReportSelection(sel), []);
  // Hours on the job not yet priced on this invoice (InvoiceHours reports it).
  const [unpricedHours, setUnpricedHours] = useState(0);

  async function sendInvoice(confirmUnpriced = false) {
    if (!sendTo.trim()) {
      toast.error("Enter an email address to send to");
      return;
    }
    // Over the email size limit: say so before anything is encoded or sent (UX audit, Dec 2026).
    const attachedBytes = attachments.reduce((s, a) => s + a.file.size, 0);
    if (attachedBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
      toast.error(
        `The attachments are ${formatBytes(attachedBytes)} — over the ${formatBytes(MAX_ATTACHMENT_TOTAL_BYTES)} email limit. Remove a file and send again.`
      );
      return;
    }
    if (includeReport && !reportSelection) {
      toast.error("The job report hasn't loaded yet — wait for it, or untick it");
      return;
    }
    setSending(true);
    try {
      const extra = await Promise.all(
        attachments.map(async (a) => ({ filename: a.file.name, content: await fileToBase64(a.file) }))
      );
      const res = await fetch(`/api/invoices/${invoice.id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: sendTo,
          message: sendMessage,
          ...(includeReport && reportSelection ? { jobReport: reportSelection } : {}),
          ...(extra.length ? { attachments: extra } : {}),
          confirmUnpriced,
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data?.code === "unpriced_hours" && !confirmUnpriced) {
        setSending(false);
        if ((await confirmDialog(confirmFromText(`${data.error}\n\nSend it without them?`, {})))) await sendInvoice(true);
        return;
      }
      if (!res.ok) throw new Error(data.error);
      const extras = [
        data.jobReportAttached ? "job report" : null,
        data.attachmentCount ? `${data.attachmentCount} attached file${data.attachmentCount === 1 ? "" : "s"}` : null,
      ].filter(Boolean);
      toast.success(`Invoice${extras.length ? ` and ${extras.join(" and ")}` : ""} emailed to ${data.sentTo}`);
      if (data.reportNotice) toast.warning(data.reportNotice);
      if (data.warning) toast.warning(data.warning);
      setStatus("sent");
      setAttachments([]);
      setSendOpen(false);
      router.refresh(); // the log shows the send
    } catch (err: any) {
      toast.error(userMessage(err, "Failed to send invoice"));
    }
    setSending(false);
  }

  async function pushToXero() {
    if (
      unpricedHours > 0 &&
      !(await confirmDialog(confirmFromText(unpricedPushConfirm(unpricedHours), {})))
    ) {
      return;
    }
    setPushing(true);
    try {
      const res = await fetch("/api/xero/push-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Confirmed above when hours are unpriced; the server re-checks.
        body: JSON.stringify({ invoiceId: invoice.id, confirmUnpriced: unpricedHours > 0 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(pushedMessage(!!data.updated));
      setPushed(true);
      router.refresh(); // the log shows the push
    } catch (err: any) {
      toast.error(userMessage(err, pushFailedMessage(pushed)));
    }
    setPushing(false);
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/invoices">
            <Button variant="ghost" size="sm" className="gap-2 text-slate-500"><ArrowLeft className="w-4 h-4" />Back</Button>
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900">{formatInvoiceNumber(invoice.invoice_number)} — {invoice.title}</h1>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${invoiceStatusColors[status] ?? ""}`}>{status}</span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">{billingName(invoice.customers)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a href={`/api/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm" className="gap-2"><FileDown className="w-3.5 h-3.5" />PDF</Button>
          </a>
          <Link prefetch={false} href={`/dashboard/invoices/${invoice.id}/edit`}>
            <Button variant="outline" size="sm" className="gap-2"><Pencil className="w-3.5 h-3.5" />Edit</Button>
          </Link>

          <Dialog
            open={sendOpen}
            onOpenChange={(open) => {
              setSendOpen(open);
              if (!open) {
                setReportShown(false);
                setIncludeReport(false);
                setReportSelection(null);
              }
            }}
          >
            <DialogTrigger
              render={
                <Button variant="outline" className="gap-2">
                  <Send className="w-4 h-4" />
                  {status === "draft" ? "Send to Customer" : "Resend"}
                </Button>
              }
            />
            <KeyboardSafeDialogContent
              className={invoice.job_id ? "sm:max-w-xl" : undefined}
              header={
                <DialogHeader>
                  <DialogTitle>Send Invoice {formatInvoiceNumber(invoice.invoice_number)}</DialogTitle>
                  <DialogDescription>
                    Emails a PDF copy of this invoice to the customer{invoice.job_id ? ", optionally with a job report and photos" : ""}.
                  </DialogDescription>
                </DialogHeader>
              }
              footer={
                <div className="flex justify-end">
                  <Button onClick={() => sendInvoice()} disabled={sending} className="gap-2 bg-blue-600 hover:bg-blue-700">
                    <Send className="w-4 h-4" />
                    {sending ? (includeReport ? "Making report and sending..." : "Sending...") : "Send Email"}
                  </Button>
                </div>
              }
            >
              <div className="space-y-3">
                {attention && (
                  <p className="text-sm text-slate-600">
                    The invoice is addressed to <span className="font-medium">{billingName(invoice.customers)}</span>, Attn: {attention}.
                  </p>
                )}
                <div className="space-y-2">
                  <Label>Send to</Label>
                  <Input type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="customer@example.com" />
                </div>
                <div className="space-y-2">
                  <Label>Message (optional)</Label>
                  <Textarea value={sendMessage} onChange={(e) => setSendMessage(e.target.value)} rows={3} placeholder="Add a personal note..." />
                </div>
                <div className="space-y-2">
                  <Label>Attachments (optional)</Label>
                  <InvoiceAttachmentsField value={attachments} onChange={setAttachments} disabled={sending} />
                </div>
                {invoice.job_id && (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={includeReport}
                        onChange={(e) => {
                          setIncludeReport(e.target.checked);
                          if (e.target.checked) setReportShown(true);
                        }}
                      />
                      Include photos or a job report
                    </label>
                    {reportShown && (
                      <div className={includeReport ? undefined : "hidden"}>
                        <JobReportOptions invoiceId={invoice.id} onChange={onReportChange} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </KeyboardSafeDialogContent>
          </Dialog>

          {pushed && (
            <span className="flex items-center gap-1.5 text-sm text-green-700 font-medium">
              <CheckCircle2 className="w-4 h-4" /> In Xero
            </span>
          )}
          {xeroConnected ? (
            <Button
              onClick={pushToXero}
              disabled={pushing || !canPushXero}
              title={canPushXero ? undefined : ADMIN_ONLY_HINT}
              aria-label={canPushXero ? undefined : `${pushToXeroLabel(pushed, false)} — ${ADMIN_ONLY_HINT}`}
              variant={pushed ? "outline" : "default"}
              className={pushed ? "gap-2" : "gap-2 bg-blue-600 hover:bg-blue-700"}
            >
              <Send className="w-4 h-4" />
              {pushToXeroLabel(pushed, pushing)}
            </Button>
          ) : !pushed ? (
            <Link href="/dashboard/settings">
              <Button variant="outline" size="sm" className="gap-2">
                <ExternalLink className="w-3.5 h-3.5" /> Connect Xero first
              </Button>
            </Link>
          ) : null}

          {(
            <Button
              variant="outline"
              size="sm"
              className="gap-2 text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="w-3.5 h-3.5" />Delete
            </Button>
          )}
        </div>
      </div>

      <DeleteInvoiceDialog
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoice_number}
        invoiceTitle={invoice.title}
        inXero={!!invoice.xero_invoice_id}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Customer</CardTitle></CardHeader>
          <CardContent className="text-sm space-y-1">
            <p className="font-medium">{billingName(invoice.customers)}</p>
            {attention && <p className="text-slate-500">Attn: {attention}</p>}
            {billingAddressLines(billingAddress).map((line, i) => (
              <p key={`addr-${i}`} className="text-slate-500">{line}</p>
            ))}
            {invoice.customers?.email && <p className="text-slate-500">{invoice.customers.email}</p>}
            {invoice.customers?.phone && <p className="text-slate-500">{invoice.customers.phone}</p>}
            {jobSite && (
              <div className="pt-2 mt-2 border-t">
                <p className="text-xs text-slate-400 uppercase">
                  {invoice.job_id ? "Job site" : "Site"}
                  {jobSite.jobNumber && invoice.job_id ? (
                    <> · <Link href={`/dashboard/jobs/${invoice.job_id}`} className="hover:underline">Job #{jobSite.jobNumber}</Link></>
                  ) : null}
                </p>
                {jobSite.lines.map((line, i) => <p key={i}>{line}</p>)}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Details</CardTitle></CardHeader>
          <CardContent className="text-sm space-y-1">
            <div className="flex justify-between"><span className="text-slate-500">Created</span><span>{formatDate(invoice.created_at)}</span></div>
            {invoice.customer_po && <div className="flex justify-between"><span className="text-slate-500">Customer PO</span><span className="font-medium">{invoice.customer_po}</span></div>}
            {invoice.due_date && <div className="flex justify-between"><span className="text-slate-500">Due</span><span>{formatDate(invoice.due_date)}</span></div>}
            {invoice.xero_invoice_id && <div className="flex justify-between"><span className="text-slate-500">Xero ID</span><span className="text-xs font-mono truncate ml-2">{invoice.xero_invoice_id}</span></div>}
          </CardContent>
        </Card>
      </div>

      {progress && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex justify-between">
              <span>Progress claim no. {progress.claimNumber}</span>
              <span>{progress.pctToDate}% claimed to date</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="h-2 w-full rounded bg-slate-100 overflow-hidden flex">
              <div className="bg-slate-400" style={{ width: `${Math.min(100, Math.max(0, progress.pctPrevious))}%` }} />
              <div className="bg-slate-800" style={{ width: `${Math.min(100 - Math.min(100, Math.max(0, progress.pctPrevious)), Math.max(0, progress.pctThis))}%` }} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
              {[
                { label: "Contract value", value: progress.contractValue, pct: "ex GST" },
                { label: "Previously claimed", value: progress.previous, pct: `${progress.pctPrevious}%` },
                { label: "This claim", value: progress.thisClaim, pct: `${progress.pctThis}%` },
                { label: "Claimed to date", value: progress.toDate, pct: `${progress.pctToDate}%` },
                { label: "Balance to claim", value: progress.balance, pct: "" },
              ].map((c) => (
                <div key={c.label}>
                  <p className="text-xs text-slate-500">{c.label}</p>
                  <p className={`font-semibold ${c.value < 0 ? "text-red-600" : ""}`}>${c.value.toFixed(2)}</p>
                  {c.pct && <p className="text-xs text-slate-400">{c.pct}</p>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <InvoicePayments
        invoiceId={invoice.id}
        total={invoice.total}
        amountPaid={invoice.amount_paid}
        status={status}
        inXero={!!invoice.xero_invoice_id}
        payments={payments}
      />

      <InvoiceCreditNotes
        invoice={invoice}
        pos={jobPos}
        credits={credits}
        linesByNote={creditLines}
        xeroConnected={xeroConnected}
        canPushXero={canPushXero}
      />

      {invoice.job_id && <InvoiceHours invoiceId={invoice.id} onPricedChange={setUnpricedHours} inXero={pushed} />}

      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-slate-50">
                <th className="text-left px-4 py-3 font-medium text-slate-500">Item</th>
                <th className="text-right px-4 py-3 font-medium text-slate-500 w-16">Qty</th>
                <th className="text-right px-4 py-3 font-medium text-slate-500 w-24">Unit Price</th>
                <th className="text-right px-4 py-3 font-medium text-slate-500 w-24">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {invoice.invoice_items?.map((item: any) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{item.name}</p>
                    {item.description && <p className="text-xs text-slate-500">{item.description}</p>}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-700">{item.quantity}</td>
                  <td className="px-4 py-3 text-right text-slate-700">${Number(item.unit_price).toFixed(2)}</td>
                  <td className="px-4 py-3 text-right font-medium">${Number(item.total).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t px-4 py-3 space-y-1.5 bg-slate-50 text-sm">
            <div className="flex justify-between text-slate-600"><span>Subtotal (ex GST)</span><span>${Number(invoice.subtotal).toFixed(2)}</span></div>
            <div className="flex justify-between text-slate-600"><span>GST (10%)</span><span>${Number(invoice.tax_amount).toFixed(2)}</span></div>
            <div className="flex justify-between font-bold text-slate-900 text-base border-t pt-1.5"><span>Total</span><span>${Number(invoice.total).toFixed(2)}</span></div>
          </div>
        </CardContent>
      </Card>

      {invoice.work_description && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Work Carried Out</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-slate-600 whitespace-pre-wrap">{invoice.work_description}</p></CardContent>
        </Card>
      )}

      {invoice.notes && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Notes</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-slate-600">{invoice.notes}</p></CardContent>
        </Card>
      )}

      <Card id="log">
        <CardHeader><CardTitle className="text-sm">Log</CardTitle></CardHeader>
        <CardContent>
          {events ? (
            <InvoiceLogList events={events} />
          ) : (
            <p className="text-sm text-slate-400">The invoice log isn&apos;t switched on yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
