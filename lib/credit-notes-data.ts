import type { SupabaseClient } from "@supabase/supabase-js";
import { renderToBuffer } from "@react-pdf/renderer";
import { CreditNotePdf } from "@/lib/pdf/credit-note-template";
import { loadLogo } from "@/lib/pdf/logo";
import { businessInfo } from "@/lib/business-info";
import { loadBillingAddress } from "@/lib/customer-address-load";
import { INVOICE_SITE_SELECT } from "@/lib/job-site";
import { loadInvoiceSite } from "@/lib/invoice-site";
import {
  CREDIT_NOTE_COLUMNS,
  CREDIT_NOTE_LINE_COLUMNS,
  isMissingCreditNotes,
  sumCredits,
  type CreditNoteLineRow,
  type CreditNoteRow,
} from "@/lib/credit-notes";

// Reads for credit notes (0139, a draft until applied). Always with the
// CALLER's client — the tables are office/admin only by RLS.

export interface CreditNoteContext {
  note: CreditNoteRow;
  lines: CreditNoteLineRow[];
  invoice: any;
  /** Every credit note on the same invoice (this one included). */
  siblings: CreditNoteRow[];
}

export type LoadResult =
  | { ok: true; context: CreditNoteContext }
  | { ok: false; status: 404 | 409 | 500; error: string };

export async function loadCreditNoteContext(supabase: SupabaseClient, id: string): Promise<LoadResult> {
  const { data: note, error } = await supabase.from("invoice_credit_notes").select(CREDIT_NOTE_COLUMNS).eq("id", id).maybeSingle();
  if (error) {
    if (isMissingCreditNotes(error)) return { ok: false, status: 409, error: "Credit notes aren't switched on yet." };
    console.error("credit note read failed:", error.code ?? error);
    return { ok: false, status: 500, error: "Couldn't load the credit note. Try again." };
  }
  if (!note) return { ok: false, status: 404, error: "Credit note not found." };
  const n = note as unknown as CreditNoteRow;
  const [linesRes, invRes, sibRes] = await Promise.all([
    supabase.from("invoice_credit_note_lines").select(CREDIT_NOTE_LINE_COLUMNS).eq("credit_note_id", id).order("sort_order"),
    supabase
      .from("invoices")
      .select(`*, customers(name, company, email, phone), ${INVOICE_SITE_SELECT}`)
      .eq("id", n.invoice_id)
      .maybeSingle(),
    supabase.from("invoice_credit_notes").select(CREDIT_NOTE_COLUMNS).eq("invoice_id", n.invoice_id),
  ]);
  if (linesRes.error || invRes.error || sibRes.error || !invRes.data) {
    console.error("credit note context read failed:", linesRes.error?.code, invRes.error?.code, sibRes.error?.code);
    return { ok: false, status: 500, error: "Couldn't load the credit note. Try again." };
  }
  return {
    ok: true,
    context: {
      note: n,
      lines: (linesRes.data ?? []) as unknown as CreditNoteLineRow[],
      invoice: invRes.data,
      siblings: (sibRes.data ?? []) as unknown as CreditNoteRow[],
    },
  };
}

/** The credit note's PDF. */
export async function renderCreditNotePdf(supabase: SupabaseClient, ctx: CreditNoteContext): Promise<Buffer> {
  const { note, lines, invoice, siblings } = ctx;
  const logo = loadLogo();
  const [billingAddress, jobSite] = await Promise.all([
    loadBillingAddress(supabase, invoice.customer_id),
    loadInvoiceSite(supabase, invoice),
  ]);
  return renderToBuffer(
    CreditNotePdf({
      creditNumber: note.credit_number,
      issuedOn: note.issued_on,
      reason: note.reason,
      description: note.description,
      status: note.status,
      voidReason: note.void_reason,
      invoiceNumber: invoice.invoice_number,
      customer: { ...invoice.customers, billing_address: billingAddress },
      contactName: invoice.contact_name ?? null,
      jobSite,
      poNumber: note.po_number,
      lines: lines.map((l) => ({
        name: l.name,
        description: l.description,
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
        amount: Number(l.amount),
      })),
      subtotal: Number(note.subtotal),
      taxAmount: Number(note.tax_amount),
      total: Number(note.total),
      invoiceTotal: Number(invoice.total) || 0,
      creditedToDate: sumCredits(siblings).total,
      amountPaid: Number(invoice.amount_paid ?? 0),
      business: businessInfo,
      logo: logo ?? undefined,
    })
  );
}
