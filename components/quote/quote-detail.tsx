"use client";

import { useState } from "react";
import { attentionName, billingName } from "@/lib/customer-billing";
import { billingAddressLines } from "@/lib/customer-address";
import { quoteBudgetPo } from "@/lib/quote-job-po";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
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
import { ArrowLeft, Send, CheckCircle2, XCircle, Pencil, Briefcase, FileDown } from "lucide-react";
import Link from "next/link";
import { formatDate } from "@/lib/date";
import { quoteStatusColors } from "@/lib/badge-colors";
import { userMessage } from "@/lib/user-message";

interface Props {
  quote: any;
  /** customers.billing_address (0114, drafted — null until it is applied). */
  billingAddress?: string | null;
}

export function QuoteDetail({ quote, billingAddress = null }: Props) {
  const router = useRouter();
  const supabase = createClient();
  const [status, setStatus] = useState(quote.status);
  const [updating, setUpdating] = useState(false);
  const [converting, setConverting] = useState(false);
  const [converted, setConverted] = useState(!!quote.job_id);
  const [sending, setSending] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendTo, setSendTo] = useState(quote.customers?.email ?? "");
  const [sendMessage, setSendMessage] = useState("");

  async function updateStatus(newStatus: string) {
    setUpdating(true);
    const { error } = await supabase.from("quotes").update({ status: newStatus }).eq("id", quote.id);
    if (error) {
      toast.error(userMessage(error));
    } else {
      setStatus(newStatus);
      toast.success(`Quote marked as ${newStatus}`);
      router.refresh();
    }
    setUpdating(false);
  }

  async function sendQuote() {
    if (!sendTo.trim()) {
      toast.error("Enter an email address to send to");
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`/api/quotes/${quote.id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: sendTo, message: sendMessage }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(`Quote emailed to ${data.sentTo}`);
      setStatus("sent");
      setSendOpen(false);
      router.refresh();
    } catch (err: any) {
      toast.error(userMessage(err, "Failed to send quote"));
    }
    setSending(false);
  }

  async function convertToJob() {
    setConverting(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { data: job, error } = await supabase
      .from("jobs")
      .insert({
        title: quote.title,
        description: quote.notes || null,
        customer_id: quote.customer_id,
        site_id: quote.site_id || null,
        job_type: "service",
        status: "pending",
        created_by: user?.id,
      })
      .select()
      .single();

    if (error || !job) {
      toast.error(userMessage(error, "Failed to create job"));
      setConverting(false);
      return;
    }

    const items = quote.quote_items ?? [];
    if (items.length > 0) {
      const { error: itemsError } = await supabase.from("job_items").insert(
        items.map((i: any) => ({
          job_id: job.id,
          name: i.name,
          description: i.description,
          quantity: i.quantity,
          unit_price: i.unit_price,
        }))
      );

      // Without its line items the new job carries no scope and no money, and
      // "Job created from quote" is then a claim about work nobody can bill.
      if (itemsError) {
        toast.error(`Job created, but the quote's line items did not copy across: ${userMessage(itemsError, "the server didn't say why")}`);
      }
    }

    // The link back is what stops this quote being converted a SECOND time —
    // `setConverted` only affects this render, so a discarded result here means
    // the next person to open the quote can create a duplicate job for the
    // same work. Same dedupe-write shape as the Xero and calendar link writes.
    const { error: linkError, count: linkCount } = await supabase
      .from("quotes")
      .update({ job_id: job.id }, { count: "exact" })
      .eq("id", quote.id);

    if (linkError || linkCount === 0) {
      toast.error(
        `Job ${job.job_number ?? job.id} was created, but this quote could not be linked to it ` +
          `(${linkError?.message ?? "no rows updated"}). DO NOT convert again — that would create a ` +
          `second job for the same work. Link it manually.`
      );
      setConverting(false);
      router.push(`/dashboard/jobs/${job.id}`);
      return;
    }

    // The quote total becomes the job's budget (Justin, 31 Oct 2026: "Quote
    // total, split by cost centre"). It lands on the PO tab unsplit; the
    // office splits it across cost centres there, which also lets the crew
    // raise supplier orders against it.
    // Same rule as the phone's conversion (lib/quote-job-po.ts).
    const budgetPo = quoteBudgetPo(job.job_number ?? "JOB", [], quote.subtotal);
    const quoteValue = budgetPo?.total_value ?? 0;
    if (budgetPo) {
      const { error: poError } = await supabase.from("purchase_orders").insert({ job_id: job.id, ...budgetPo });
      if (poError) {
        toast.error("Job created, but the quote total didn't carry across as its budget. Add it on the job's PO tab.");
        setConverted(true);
        router.push(`/dashboard/jobs/${job.id}?tab=po`);
        return;
      }
    }

    toast.success(quoteValue > 0 ? "Job created from quote — split the quote total across cost centres" : "Job created from quote");
    setConverted(true);
    router.push(quoteValue > 0 ? `/dashboard/jobs/${job.id}?tab=po` : `/dashboard/jobs/${job.id}`);
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/quotes">
            <Button variant="ghost" size="sm" className="gap-2 text-slate-500">
              <ArrowLeft className="w-4 h-4" />Back
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900">#{quote.quote_number} — {quote.title}</h1>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${quoteStatusColors[status] ?? ""}`}>{status}</span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">{billingName(quote.customers)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm" className="gap-2"><FileDown className="w-3.5 h-3.5" />PDF</Button>
          </a>
          <Link prefetch={false} href={`/dashboard/quotes/${quote.id}/edit`}>
            <Button variant="outline" size="sm" className="gap-2"><Pencil className="w-3.5 h-3.5" />Edit</Button>
          </Link>

          <Dialog open={sendOpen} onOpenChange={setSendOpen}>
            <DialogTrigger
              render={
                <Button className="gap-2 bg-blue-600 hover:bg-blue-700">
                  <Send className="w-4 h-4" />
                  {status === "draft" ? "Send to Customer" : "Resend"}
                </Button>
              }
            />
            <KeyboardSafeDialogContent
              header={
                <DialogHeader>
                  <DialogTitle>Send Quote #{quote.quote_number}</DialogTitle>
                  <DialogDescription>Emails a PDF copy of this quote to the customer.</DialogDescription>
                </DialogHeader>
              }
              footer={
                <div className="flex justify-end">
                  <Button onClick={sendQuote} disabled={sending} className="gap-2 bg-blue-600 hover:bg-blue-700">
                    <Send className="w-4 h-4" />
                    {sending ? "Sending..." : "Send Email"}
                  </Button>
                </div>
              }
            >
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label>Send to</Label>
                  <Input type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="customer@example.com" />
                </div>
                <div className="space-y-2">
                  <Label>Message (optional)</Label>
                  <Textarea value={sendMessage} onChange={(e) => setSendMessage(e.target.value)} rows={3} placeholder="Add a personal note..." />
                </div>
              </div>
            </KeyboardSafeDialogContent>
          </Dialog>

          {status === "sent" && (
            <>
              <Button onClick={() => updateStatus("declined")} disabled={updating} variant="outline" className="gap-2 text-red-600 hover:text-red-700">
                <XCircle className="w-4 h-4" />Declined
              </Button>
              <Button onClick={() => updateStatus("accepted")} disabled={updating} className="gap-2 bg-green-600 hover:bg-green-700">
                <CheckCircle2 className="w-4 h-4" />Accepted
              </Button>
            </>
          )}

          {status === "accepted" && (
            converted ? (
              <span className="flex items-center gap-1.5 text-sm text-green-700 font-medium">
                <CheckCircle2 className="w-4 h-4" /> Converted to Job
              </span>
            ) : (
              <Button onClick={convertToJob} disabled={converting} className="gap-2 bg-slate-900 hover:bg-slate-800">
                <Briefcase className="w-4 h-4" />
                {converting ? "Creating job..." : "Convert to Job"}
              </Button>
            )
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Customer</CardTitle></CardHeader>
          <CardContent className="text-sm space-y-1">
            <p className="font-medium">{billingName(quote.customers)}</p>
            {attentionName(quote.customers) && <p className="text-slate-500">Attn: {attentionName(quote.customers)}</p>}
            {billingAddressLines(billingAddress).map((line, i) => (
              <p key={`addr-${i}`} className="text-slate-500">{line}</p>
            ))}
            {quote.customers?.email && <p className="text-slate-500">{quote.customers.email}</p>}
            {quote.customers?.phone && <p className="text-slate-500">{quote.customers.phone}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Details</CardTitle></CardHeader>
          <CardContent className="text-sm space-y-1">
            <div className="flex justify-between"><span className="text-slate-500">Created</span><span>{formatDate(quote.created_at)}</span></div>
            {quote.valid_until && <div className="flex justify-between"><span className="text-slate-500">Valid Until</span><span>{formatDate(quote.valid_until)}</span></div>}
          </CardContent>
        </Card>
      </div>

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
              {quote.quote_items?.map((item: any) => (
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
            <div className="flex justify-between text-slate-600"><span>Subtotal (ex GST)</span><span>${Number(quote.subtotal).toFixed(2)}</span></div>
            <div className="flex justify-between text-slate-600"><span>GST (10%)</span><span>${Number(quote.tax_amount).toFixed(2)}</span></div>
            <div className="flex justify-between font-bold text-slate-900 text-base border-t pt-1.5"><span>Total</span><span>${Number(quote.total).toFixed(2)}</span></div>
          </div>
        </CardContent>
      </Card>

      {quote.notes && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Notes</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-slate-600 whitespace-pre-wrap">{quote.notes}</p></CardContent>
        </Card>
      )}
    </div>
  );
}
