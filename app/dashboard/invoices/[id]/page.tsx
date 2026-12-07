export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import { InvoiceDetail } from "@/components/invoice/invoice-detail";
import { INVOICE_SITE_SELECT } from "@/lib/job-site";
import { loadInvoiceSite } from "@/lib/invoice-site";
import { INVOICE_EVENT_SELECT, isMissingEventsTable, toInvoiceEvents } from "@/lib/invoice-events";
import { loadBillingAddress } from "@/lib/customer-address-load";
import { getViewer } from "@/lib/auth/viewer";
import { CREDIT_NOTE_LINE_COLUMNS, type CreditNoteLineRow } from "@/lib/credit-notes";
import { loadCreditsForInvoices } from "@/lib/credit-notes-read";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  // Push / Update in Xero is admin only (/api/xero/push-invoice: requireAdmin):
  // office sees the button disabled with "Admin only" rather than a refusal.
  const viewer = await getViewer();
  const canPushXero = viewer?.profile?.role === "admin";

  const [{ data: invoice }, { data: xeroToken }, paymentsRes, eventsRes] = await Promise.all([
    supabase.from("invoices").select(`*, customers(name, company, email, phone), invoice_items(*), ${INVOICE_SITE_SELECT}`).eq("id", id).single(),
    supabase.from("xero_tokens").select("tenant_name").single(),
    supabase.from("invoice_payments").select("id, amount, paid_on, method, reference").eq("invoice_id", id).order("paid_on"),
    // The invoice log (0127, drafted). null = not switched on yet (or unreadable).
    supabase.from("invoice_events").select(INVOICE_EVENT_SELECT).eq("invoice_id", id).order("created_at", { ascending: false }).limit(200),
  ]);

  if (!invoice) notFound();
  const [billingAddress, jobSite] = await Promise.all([
    loadBillingAddress(supabase, invoice.customer_id),
    loadInvoiceSite(supabase, invoice),
  ]);
  if (eventsRes.error && !isMissingEventsTable(eventsRes.error)) console.error("invoice page: log unavailable", eventsRes.error.code ?? eventsRes.error);
  const events = eventsRes.error ? null : toInvoiceEvents(eventsRes.data);

  // Credit notes to the builder (0139, a draft until applied): null = not switched on.
  const [credits, posRes] = await Promise.all([
    loadCreditsForInvoices(supabase, [id]),
    invoice.job_id
      ? supabase.from("purchase_orders").select("id, po_number, total_value").eq("job_id", invoice.job_id).order("po_number")
      : Promise.resolve({ data: [], error: null }),
  ]);
  const linesByNote: Record<string, CreditNoteLineRow[]> = {};
  if (credits && credits.length > 0) {
    const { data: lineRows } = await supabase
      .from("invoice_credit_note_lines")
      .select(`credit_note_id, ${CREDIT_NOTE_LINE_COLUMNS}`)
      .in("credit_note_id", credits.map((c) => c.id))
      .order("sort_order");
    for (const r of (lineRows ?? []) as unknown as (CreditNoteLineRow & { credit_note_id: string })[]) {
      (linesByNote[r.credit_note_id] ??= []).push(r);
    }
  }

  // A database without invoice_payments (migration 0081) answers 42P01 / PGRST205: the payments card then says so instead of
  // offering a form that cannot save. Any other error is logged and shows the
  // same way rather than taking the invoice page down.
  if (paymentsRes.error) console.error("invoice page: payments unavailable", paymentsRes.error);
  const payments = paymentsRes.error ? null : paymentsRes.data ?? [];

  return (
    <InvoiceDetail
      invoice={invoice}
      jobSite={jobSite}
      billingAddress={billingAddress}
      xeroConnected={!!xeroToken}
      canPushXero={canPushXero}
      payments={payments}
      events={events}
      credits={credits}
      creditLines={linesByNote}
      jobPos={(posRes.data ?? []) as { id: string; po_number: string; total_value: number | null }[]}
    />
  );
}
