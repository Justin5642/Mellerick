import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { recordInvoiceEvent } from "@/lib/invoice-events";

// Remove a payment recorded against an invoice (migration 0081). Office/admin,
// as the caller under RLS; 0081's trigger then puts amount_paid and the
// status back (a paid invoice returns to sent, or overdue past its due date).
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string; paymentId: string }> }) {
  const { id, paymentId } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const supabase = await callerClient(request);

  // Read first so the log can say which payment went (0127, drafted).
  const { data: payment } = await supabase
    .from("invoice_payments")
    .select("amount, paid_on, method")
    .eq("id", paymentId)
    .eq("invoice_id", id)
    .maybeSingle();
  const { error, count } = await supabase
    .from("invoice_payments")
    .delete({ count: "exact" })
    .eq("id", paymentId)
    .eq("invoice_id", id);
  if (error || count === 0) {
    if (error) console.error("invoice payments: delete failed", error);
    return NextResponse.json({ error: "That payment could not be removed." }, { status: error ? 500 : 404 });
  }
  await recordInvoiceEvent(supabase, id, "payment_removed", {
    amount: payment ? Number(payment.amount) : null,
    paid_on: payment?.paid_on ?? null,
    method: payment?.method ?? null,
    payment_id: paymentId,
  });
  return NextResponse.json({ ok: true });
}
