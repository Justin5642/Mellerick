import { NextRequest, NextResponse } from "next/server";
import { CreditNote, LineAmountTypes, type LineItem } from "xero-node";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { getRefreshedXero, describeXeroError } from "@/lib/xero";
import { billingName } from "@/lib/customer-billing";
import { formatInvoiceNumber } from "@/lib/utils";
import { formatCreditNumber } from "@/lib/credit-notes";
import { loadCreditNoteContext } from "@/lib/credit-notes-data";
import { recordInvoiceEvent } from "@/lib/invoice-events";

// Send a credit note to Xero (0139, a draft until applied) — admin only, as
// pushing invoices is. Creates an AUTHORISED sales credit note (ACCRECCREDIT)
// for the same contact as the invoice, coded to the sales account, then
// applies it to the invoice in Xero when the invoice is there. The Xero link
// is saved first, so pressing it again only retries the "apply" step and
// never makes a second credit note.

export const maxDuration = 30;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  if (!isUuid(id)) return NextResponse.json({ error: "Credit note not found." }, { status: 404 });

  try {
    const supabase = await callerClient(request);
    const loaded = await loadCreditNoteContext(supabase, id);
    if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
    const { note, lines, invoice } = loaded.context;
    if (note.status === "void") return NextResponse.json({ error: "This credit note is void, so it isn't sent to Xero." }, { status: 409 });
    if (note.xero_credit_note_id && note.xero_allocated) {
      return NextResponse.json({ ok: true, already: true, applied: true });
    }

    const { xero, tenantId, defaultSalesAccountCode } = await getRefreshedXero();
    if (!defaultSalesAccountCode) {
      return NextResponse.json({ error: "Set a Xero sales account code in Settings before sending credit notes." }, { status: 400 });
    }

    let xeroId = note.xero_credit_note_id;
    let xeroNumber = note.xero_credit_note_number;
    if (!xeroId) {
      const gst = Number(note.tax_amount) > 0;
      const lineItems: LineItem[] = lines.map((l) => ({
        description: l.name + (l.description ? ` — ${l.description}` : ""),
        quantity: Number(l.quantity),
        unitAmount: Number(l.unit_price),
        taxType: gst ? "OUTPUT" : "EXEMPTOUTPUT",
        accountCode: defaultSalesAccountCode,
      }));
      const reference = [formatCreditNumber(note.credit_number), `against ${formatInvoiceNumber(invoice.invoice_number)}`, note.po_number]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 255);
      const res = await xero.accountingApi.createCreditNotes(
        tenantId,
        {
          creditNotes: [
            {
              type: CreditNote.TypeEnum.ACCRECCREDIT,
              contact: { name: billingName(invoice.customers), emailAddress: invoice.customers?.email ?? undefined },
              date: note.issued_on,
              lineItems,
              lineAmountTypes: LineAmountTypes.Exclusive,
              reference,
              status: CreditNote.StatusEnum.AUTHORISED,
            },
          ],
        },
        undefined,
        undefined,
        `credit-note-${note.id}`
      );
      const created = res.body.creditNotes?.[0];
      xeroId = created?.creditNoteID ?? null;
      xeroNumber = created?.creditNoteNumber ?? null;
      if (!xeroId) return NextResponse.json({ error: "Xero didn't return the credit note. Check Xero before trying again." }, { status: 502 });

      let linkError: { code?: string; message: string } | null = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { error } = await supabase
          .from("invoice_credit_notes")
          .update({ xero_credit_note_id: xeroId, xero_credit_note_number: xeroNumber })
          .eq("id", note.id);
        linkError = error;
        if (!error) break;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 150 * attempt));
      }
      if (linkError) {
        console.error("credit note Xero link write failed:", linkError.code ?? linkError.message);
        return NextResponse.json(
          {
            error:
              `The credit note WAS created in Xero as ${xeroNumber ?? xeroId} but couldn't be linked here. ` +
              "DO NOT press it again — that would make a second credit note in Xero. Ask for it to be linked by hand.",
            requiresManualReconciliation: true,
          },
          { status: 409 }
        );
      }
      await recordInvoiceEvent(supabase, note.invoice_id, "credit_note_xero", {
        credit_note_id: note.id,
        credit_number: note.credit_number,
        xero_number: xeroNumber ? String(xeroNumber).slice(0, 50) : null,
      });
    }

    // Apply it to the invoice in Xero.
    let applied = false;
    let notice: string | null = null;
    if (!invoice.xero_invoice_id) {
      notice = "The invoice isn't in Xero, so the credit note wasn't applied to it there. Push the invoice, then press this again.";
    } else {
      try {
        await xero.accountingApi.createCreditNoteAllocation(tenantId, xeroId, {
          allocations: [{ invoice: { invoiceID: invoice.xero_invoice_id }, amount: Number(note.total), date: note.issued_on }],
        });
        applied = true;
        const { error: flagError } = await supabase.from("invoice_credit_notes").update({ xero_allocated: true }).eq("id", note.id);
        // Applied in Xero already; only our "applied" mark didn't save — pressing again re-tries it.
        if (flagError) console.error("credit note applied mark not saved:", flagError.code ?? flagError.message);
      } catch (allocErr) {
        console.error("credit note allocation failed:", describeXeroError(allocErr));
        notice =
          "The credit note is in Xero but couldn't be applied to the invoice there (it may already be paid). " +
          "Apply or refund it in Xero.";
      }
    }
    return NextResponse.json({ ok: true, xeroNumber, applied, notice });
  } catch (err) {
    console.error("credit note Xero error:", (err as any)?.response?.body ?? err);
    reportError(err, { route: "api/credit-notes/xero", integration: "xero" });
    return NextResponse.json({ error: describeXeroError(err) }, { status: 500 });
  }
}
