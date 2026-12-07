import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { CREDIT_NOT_SWITCHED_ON, creditNoteSqlSentence, isMissingCreditNotes, validateCreditNote } from "@/lib/credit-notes";

// Issue a credit note to the builder against this invoice (0139, a draft until
// applied). Office/admin.
//
//   POST { id, reason, description, issuedOn?, purchaseOrderId?, lowerPo?, lines }
//
// `id` is the dialog's client id, so a retried POST answers the same credit
// note. Everything is done by issue_invoice_credit_note() as the CALLER: it
// works the amounts out from the lines, refuses more than is left on the
// invoice, and (lowerPo) lowers the builder PO's value by the credit.

type Params = { params: Promise<{ id: string }> };

const SENTENCES = {
  badRequest: "Something was missing from the credit note. Try again.",
  failed: "Couldn't issue the credit note. Try again.",
} as const;

export async function POST(request: NextRequest, { params }: Params) {
  const { id: invoiceId } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !isUuid(invoiceId) || !isUuid(body.id)) {
    return NextResponse.json({ error: SENTENCES.badRequest }, { status: 400 });
  }
  if (body.purchaseOrderId != null && body.purchaseOrderId !== "" && !isUuid(body.purchaseOrderId)) {
    return NextResponse.json({ error: SENTENCES.badRequest }, { status: 400 });
  }
  const issuedOn = typeof body.issuedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.issuedOn) ? body.issuedOn : null;
  const v = validateCreditNote({ reason: body.reason, description: body.description, lines: body.lines });
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const poId = isUuid(body.purchaseOrderId) ? body.purchaseOrderId : null;

  try {
    const supabase = await callerClient(request);
    const { data, error } = await supabase.rpc("issue_invoice_credit_note", {
      p_note: {
        id: body.id,
        invoice_id: invoiceId,
        purchase_order_id: poId,
        reason: v.reason,
        description: v.description,
        issued_on: issuedOn,
      },
      p_lines: v.lines,
      p_lower_po: body.lowerPo === true && !!poId,
    });
    if (error) {
      if (isMissingCreditNotes(error)) return NextResponse.json({ error: CREDIT_NOT_SWITCHED_ON }, { status: 409 });
      const sentence = creditNoteSqlSentence(error.code);
      if (sentence) {
        const status = error.code === "MJ154" ? 403 : error.code === "MJ158" ? 404 : error.code === "MJ155" ? 400 : 409;
        return NextResponse.json({ error: sentence }, { status });
      }
      console.error("credit note issue failed:", error.code, error.message);
      reportError(new Error(`credit note issue failed (${error.code ?? "no code"})`), { route: "api/invoices/credit-notes" });
      return NextResponse.json({ error: SENTENCES.failed }, { status: 500 });
    }
    return NextResponse.json({ ok: true, id: data ?? body.id });
  } catch (err) {
    console.error("credit note issue error:", err);
    reportError(err, { route: "api/invoices/credit-notes" });
    return NextResponse.json({ error: SENTENCES.failed }, { status: 500 });
  }
}
