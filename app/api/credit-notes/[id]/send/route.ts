import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { getResend, getFromAddress, getReplyTo } from "@/lib/resend";
import { escapeHtml } from "@/lib/html";
import { businessInfo } from "@/lib/business-info";
import { formatInvoiceNumber } from "@/lib/utils";
import { creditNoteFileName, creditReasonLabel, formatCreditNumber } from "@/lib/credit-notes";
import { loadCreditNoteContext, renderCreditNotePdf } from "@/lib/credit-notes-data";
import { recipientList, recordInvoiceEvent } from "@/lib/invoice-events";
import { incompleteAddresses, incompleteAddressMessage } from "@/lib/email-address";

// Email a credit note to the builder (0139, a draft until applied).
// Office/admin, every read as the caller. A void credit note isn't sent.
//
//   POST { to?, message? }  (to defaults to the customer's email)

export const maxDuration = 30;

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  if (!isUuid(id)) return NextResponse.json({ error: "Credit note not found." }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  try {
    const supabase = await callerClient(request);
    const loaded = await loadCreditNoteContext(supabase, id);
    if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
    const { note, invoice } = loaded.context;
    if (note.status === "void") return NextResponse.json({ error: "This credit note is void, so it isn't sent." }, { status: 409 });

    // Check every typed entry, not just those recipientList kept ("emma" alone has no @).
    const typed = typeof body.to === "string" && body.to.trim()
      ? body.to.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)
      : [];
    const bad = incompleteAddresses(typed);
    if (bad.length > 0) {
      return NextResponse.json({ error: incompleteAddressMessage(bad) }, { status: 400 });
    }
    const to = recipientList(typeof body.to === "string" && body.to.trim() ? body.to : invoice.customers?.email ?? "");
    if (to.length === 0) {
      return NextResponse.json(
        { error: "This customer has no email address on file. Enter an email to send to." },
        { status: 400 }
      );
    }
    const buffer = await renderCreditNotePdf(supabase, loaded.context);
    const file = creditNoteFileName(note.credit_number);
    const number = formatCreditNumber(note.credit_number);
    const invoiceNo = formatInvoiceNumber(invoice.invoice_number);
    const message = typeof body.message === "string" && body.message.trim()
      ? `<p>${escapeHtml(body.message.trim().slice(0, 2000)).replace(/\n/g, "<br/>")}</p>`
      : "";

    const { error: sendError } = await getResend().emails.send({
      from: getFromAddress(),
      replyTo: getReplyTo(),
      to,
      subject: `Credit note ${number} against invoice ${invoiceNo}${note.po_number ? ` (${note.po_number})` : ""} from ${businessInfo.name}`,
      html: `
        <div style="font-family: sans-serif; color: #1e293b; line-height: 1.5;">
          <p>Hi ${escapeHtml(invoice.customers?.name ?? "there")},</p>
          <p>Please find attached credit note <strong>${number}</strong> for <strong>$${Number(note.total).toFixed(2)}</strong> (inc. GST) against invoice <strong>${invoiceNo}</strong>${note.po_number ? ` — your order <strong>${escapeHtml(note.po_number)}</strong>` : ""}.</p>
          <p><strong>${escapeHtml(creditReasonLabel(note.reason))}:</strong> ${escapeHtml(note.description)}</p>
          ${message}
          <p>Please apply it against that invoice. If you have any questions, just reply to this email.</p>
          <p>Thanks,<br/>${businessInfo.name}</p>
        </div>
      `,
      attachments: [{ filename: file, content: buffer.toString("base64") }],
    });
    if (sendError) {
      console.error("credit note email refused:", sendError.message);
      return NextResponse.json({ error: "The email service refused the credit note. Check the email address, then try again." }, { status: 502 });
    }

    await recordInvoiceEvent(supabase, note.invoice_id, "credit_note_emailed", {
      credit_note_id: note.id,
      credit_number: note.credit_number,
      to,
      attachments: [file],
    });
    return NextResponse.json({ ok: true, sentTo: to });
  } catch (err) {
    console.error("credit note send error:", err);
    reportError(err, { route: "api/credit-notes/send", integration: "resend" });
    return NextResponse.json({ error: "Couldn't send the credit note. Try again." }, { status: 500 });
  }
}
