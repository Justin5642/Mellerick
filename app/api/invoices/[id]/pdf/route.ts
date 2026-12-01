import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { renderDocumentPdf } from "@/lib/pdf/render";
import { loadBillingAddress } from "@/lib/customer-address-load";
import { businessInfo } from "@/lib/business-info";
import { INVOICE_SITE_SELECT } from "@/lib/job-site";
import { loadInvoiceSite } from "@/lib/invoice-site";
import { invoiceProgress } from "@/lib/progress-claim";

// A user is waiting on this request while it calls an outside service (Xero,
// Google, the email provider, or the PDF renderer). Without a cap a hung
// upstream held the spinner for minutes; 30s turns that into a clear error.
export const maxDuration = 30;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Office/admin-only; Bearer (mobile) or cookie (web) via a caller-scoped client.
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const supabase = await callerClient(request);

  const { data: invoice } = await supabase
    .from("invoices")
    .select(`*, customers(name, company, email, phone), invoice_items(*), ${INVOICE_SITE_SELECT}`)
    .eq("id", id)
    .single();

  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });

  const buffer = await renderDocumentPdf({
    docType: "Tax Invoice",
    docNumber: invoice.invoice_number,
    customer: { ...invoice.customers, billing_address: await loadBillingAddress(supabase, invoice.customer_id) },
    items: invoice.invoice_items ?? [],
    subtotal: Number(invoice.subtotal),
    taxAmount: Number(invoice.tax_amount),
    total: Number(invoice.total),
    createdAt: invoice.created_at,
    dateLabel: "Due Date",
    dateValue: invoice.due_date,
    notes: invoice.notes,
    jobSite: await loadInvoiceSite(supabase, invoice),
    poNumber: invoice.customer_po,
    contactName: invoice.contact_name ?? null,
    amountPaid: Number(invoice.amount_paid ?? 0),
    progress: invoiceProgress(invoice),
    workDescription: invoice.work_description,
    business: businessInfo,
  });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="invoice-${invoice.invoice_number}.pdf"`,
    },
  });
}
