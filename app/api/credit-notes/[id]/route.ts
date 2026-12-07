import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { CREDIT_NOT_SWITCHED_ON, creditNoteSqlSentence, isMissingCreditNotes } from "@/lib/credit-notes";

// Void a credit note (0139, a draft until applied). Office/admin, as the
// CALLER. Void is final and needs a reason; the database stamps who and when
// and writes it to the invoice log. Nothing else about a credit note changes
// once issued, and it is never deleted.
//
//   PATCH { action: "void", reason }

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!isUuid(id) || body?.action !== "void") {
    return NextResponse.json({ error: "Something was missing from the request. Try again." }, { status: 400 });
  }
  if (!reason) return NextResponse.json({ error: "Say why the credit note is void." }, { status: 400 });
  if (reason.length > 500) return NextResponse.json({ error: "Keep the reason under 500 characters." }, { status: 400 });

  try {
    const supabase = await callerClient(request);
    const { data, error } = await supabase
      .from("invoice_credit_notes")
      .update({ status: "void", void_reason: reason })
      .eq("id", id)
      .select("id, status, xero_credit_note_id");
    if (error) {
      if (isMissingCreditNotes(error)) return NextResponse.json({ error: CREDIT_NOT_SWITCHED_ON }, { status: 409 });
      const sentence = creditNoteSqlSentence(error.code);
      if (sentence) return NextResponse.json({ error: sentence }, { status: 409 });
      console.error("credit note void failed:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't void the credit note. Try again." }, { status: 500 });
    }
    const row = (data ?? [])[0] as { id: string; xero_credit_note_id: string | null } | undefined;
    if (!row) return NextResponse.json({ error: "Credit note not found." }, { status: 404 });
    return NextResponse.json({ ok: true, inXero: !!row.xero_credit_note_id });
  } catch (err) {
    console.error("credit note void error:", err);
    reportError(err, { route: "api/credit-notes" });
    return NextResponse.json({ error: "Couldn't void the credit note. Try again." }, { status: 500 });
  }
}
