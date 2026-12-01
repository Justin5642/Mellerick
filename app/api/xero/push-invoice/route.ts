import { NextRequest, NextResponse } from "next/server";
import { unpricedHoursOn, unpricedRefusal } from "@/lib/invoice-hours";
import { getRefreshedXero, describeXeroError } from "@/lib/xero";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { billingName } from "@/lib/customer-billing";
import { Invoice, LineItem, Contact, Invoices, LineAmountTypes } from "xero-node";
import { reportError } from "@/lib/monitoring";
import { INVOICE_SITE_SELECT, xeroReference } from "@/lib/job-site";
import { loadInvoiceSite } from "@/lib/invoice-site";
import { recordInvoiceEvent } from "@/lib/invoice-events";

// A user is waiting on this request while it calls an outside service (Xero,
// Google, the email provider, or the PDF renderer). Without a cap a hung
// upstream held the spinner for minutes; 30s turns that into a clear error.
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    const { invoiceId, confirmUnpriced } = await request.json();

    // Server-side enforcement (not just a UI hint): only admins may push invoices
    // to Xero, whether triggered from the Approvals auto-push or the manual button.
    // Per Justin: technicians must never push, including by calling this API
    // directly. requireAdmin resolves the caller from a Bearer token (mobile) OR a
    // cookie (web); callerClient scopes the DB read to that admin under RLS.
    const guard = await requireAdmin(request);
    if (!guard.ok) return guard.response;
    const supabase = await callerClient(request);

    const { data: invoice } = await supabase
      .from("invoices")
      .select(`*, customers(name, company, email, phone), invoice_items(*), ${INVOICE_SITE_SELECT}`)
      .eq("id", invoiceId)
      .single();

    if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    // The "held until priced" rule, enforced here too (it was browser-only).
    if (invoice.job_id && confirmUnpriced !== true) {
      const unpriced = await unpricedHoursOn(supabase, invoiceId).catch(() => 0);
      if (unpriced > 0) return NextResponse.json(unpricedRefusal(unpriced, "push"), { status: 409 });
    }
    if (!invoice.invoice_items || invoice.invoice_items.length === 0) {
      return NextResponse.json({ error: "Invoice has no line items — add items before pushing to Xero" }, { status: 400 });
    }

    const { xero, tenantId, defaultSalesAccountCode } = await getRefreshedXero();

    // The sales/income account these lines post to. Previously hardcoded to
    // "200", which was archived in the org's chart of accounts and got EVERY
    // push rejected — now office-configurable (migration 0033), same as the
    // expense account code for Bills. Guard against it being cleared.
    if (!defaultSalesAccountCode) {
      return NextResponse.json(
        { error: "Set a Xero sales account code in Settings before pushing invoices" },
        { status: 400 }
      );
    }

    // Find or create Xero contact
    const contact: Contact = {
      name: billingName(invoice.customers),
      emailAddress: invoice.customers.email ?? undefined,
      phones: invoice.customers.phone ? [{ phoneType: "DEFAULT" as any, phoneNumber: invoice.customers.phone }] : undefined,
    };

    const lineItems: LineItem[] = invoice.invoice_items.map((item: any) => ({
      description: item.name + (item.description ? ` — ${item.description}` : ""),
      quantity: Number(item.quantity),
      unitAmount: Number(item.unit_price),
      taxType: "OUTPUT",
      accountCode: defaultSalesAccountCode,
    }));

    const xeroInvoice: Invoice = {
      type: Invoice.TypeEnum.ACCREC,
      contact,
      lineItems,
      lineAmountTypes: LineAmountTypes.Exclusive,
      // Xero rejects an AUTHORISED invoice with no due date ("The document
      // DueDate field must be specified."). When the office hasn't set one,
      // fall back to the issue date (due on receipt) so the push succeeds;
      // setting an explicit due_date on the invoice overrides this.
      dueDate: (invoice.due_date ?? invoice.created_at).split("T")[0],
      // The reference is what Xero prints on the invoice it emails, so it
      // carries what the customer's accounts team pays by: their PO number
      // first (0083), then our job number (also how to find a job's invoice
      // in Xero, now that Xero owns the invoice number), then the site, since
      // builders match bills to jobs by lot. Omitted when there is none of them.
      reference: xeroReference(await loadInvoiceSite(supabase, invoice), invoice.customer_po, invoice.is_progress_claim ? invoice.claim_number : null),
      // Xero owns invoice numbering: we let it auto-assign its next number
      // rather than forcing ours. Forcing it (the old approach, migration
      // 0019) only worked while the two sequences stayed aligned -- but
      // invoices are also raised directly in Xero, so Xero's sequence ran
      // ahead and every forced number collided ("Invoice # must be unique").
      // Instead we adopt Xero's assigned number back into our record after a
      // successful create (see below), and keep our original number in the
      // reference field above for traceability.
      status: Invoice.StatusEnum.AUTHORISED,
    };

    // Already pushed once (has a xero_invoice_id) -- push edits forward by
    // updating the same Xero invoice in place, rather than creating a
    // duplicate. First push still creates. Xero will itself reject the
    // update if the invoice has since been paid/voided there, which
    // surfaces as a normal error below -- we don't try to pre-empt that,
    // since the reverse-sync poll is what keeps paid/void status current
    // here and this route doesn't second-guess it.
    const isUpdate = !!invoice.xero_invoice_id;

    const response = isUpdate
      ? await xero.accountingApi.updateInvoice(tenantId, invoice.xero_invoice_id, { invoices: [xeroInvoice] })
      : await xero.accountingApi.createInvoices(tenantId, { invoices: [xeroInvoice] });
    const result = response.body.invoices?.[0];

    let adoptedNumber: number | null = null;
    if (!isUpdate) {
      // Record the Xero link first -- this is what stops a retry from creating
      // a duplicate, so it must land even if the number adoption below fails.
      //
      // THE RESULT USED TO BE DISCARDED, which made the comment above a wish
      // rather than a guarantee: when this update failed the route still
      // returned success, the next push saw no xero_invoice_id, took the CREATE
      // branch again, and the customer received a SECOND invoice for the same
      // work.
      //
      // This failure is unlike the others in this codebase, because by the time
      // we detect it the invoice ALREADY EXISTS in Xero. Simply erroring would
      // invite exactly the retry that duplicates it. So: retry the link a few
      // times ourselves, and if it still will not land, fail with the Xero
      // identifiers in the message so a human can reconcile by hand instead of
      // pressing the button again.
      let linkError: { message: string } | null = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { error } = await supabase
          .from("invoices")
          .update({ xero_invoice_id: result?.invoiceID, status: "sent" })
          .eq("id", invoiceId);
        linkError = error;
        if (!error) break;
        // A serialization conflict or a blip clears on a retry; a permission
        // failure will not, but three quick attempts cost nothing next to a
        // duplicated invoice.
        if (attempt < 3) await new Promise((r) => setTimeout(r, 150 * attempt));
      }

      if (linkError) {
        console.error("Xero link write failed after 3 attempts:", linkError.message);
        return NextResponse.json(
          {
            error:
              `The invoice WAS created in Xero as ${result?.invoiceNumber ?? result?.invoiceID} ` +
              `but could not be linked to this record (${linkError.message}). ` +
              `DO NOT RETRY — pushing again would create a duplicate in Xero. ` +
              `Set this invoice's Xero ID to ${result?.invoiceID} manually, or void the Xero invoice first.`,
            xeroInvoiceId: result?.invoiceID,
            xeroInvoiceNumber: result?.invoiceNumber,
            requiresManualReconciliation: true,
          },
          { status: 409 }
        );
      }

      // Adopt the number Xero assigned so our record matches Xero's. Xero
      // returns it with the org's prefix (e.g. "INV-12144"), but our
      // invoice_number is an integer that the UI re-prefixes via
      // formatInvoiceNumber() ("INV-" + number) -- so we store just the
      // trailing digits (12144) and the app then displays "INV-12144",
      // identical to Xero. Done as a separate update so a (near-impossible)
      // unique collision on the number can't stop the xero_invoice_id above
      // from being saved.
      const digits = String(result?.invoiceNumber ?? "").match(/(\d+)$/)?.[1];
      const parsed = digits ? parseInt(digits, 10) : NaN;
      if (!Number.isNaN(parsed)) {
        const { error: numErr } = await supabase.from("invoices").update({ invoice_number: parsed }).eq("id", invoiceId);
        if (!numErr) adoptedNumber = parsed;
        else console.error("Xero number adoption failed:", numErr);
      }
    }

    // The invoice log (0127, drafted). Never fails the push.
    await recordInvoiceEvent(
      supabase,
      invoiceId,
      isUpdate ? "xero_updated" : "xero_pushed",
      result?.invoiceNumber ? { xero_number: String(result.invoiceNumber).slice(0, 50) } : {}
    );

    return NextResponse.json({ success: true, xeroInvoiceId: result?.invoiceID, updated: isUpdate, invoiceNumber: adoptedNumber });
  } catch (err: any) {
    console.error("Push to Xero error:", err.response?.body ?? err);
    reportError(err, { route: "api/xero/push-invoice", integration: "xero" });
    return NextResponse.json({ error: describeXeroError(err) }, { status: 500 });
  }
}
