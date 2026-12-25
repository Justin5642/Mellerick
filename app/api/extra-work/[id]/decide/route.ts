import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { extraWorkSqlSentence, isExtraWorkNotSwitchedOn } from "@/lib/extra-work";
import { EXTRA_WORK_NOT_ON, isUuid, parseDecideBody, putChargeOnInvoice } from "@/lib/extra-work-office";

// The office's decision on a piece of extra work (0144, a draft): body
// { outcome: "charge" | "variation" | "rework" | "absorb", note?, amount?, estimate? }.
// Office/admin only. decide_extra_work() runs AS THE CALLER (SECURITY
// INVOKER) in one transaction — it makes the variation / mistake and moves the
// entry's time. A Charge's approved variation then goes on the job's draft
// invoice (or a new draft) as the caller; the decision is already saved by
// then, so a failure there comes back as a warning, not a refusal.

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "That extra work entry wasn't found.";

function rpcStatus(code: string | undefined): number {
  if (code === "MJ167") return 404;
  if (code === "MJ161") return 409;
  if (code === "MJ160") return 403;
  return 400;
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  const parsed = parseDecideBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const d = parsed.value;

  try {
    const db = await callerClient(request);
    const { data, error } = await db.rpc("decide_extra_work", {
      p_entry: id,
      p_outcome: d.outcome,
      p_note: d.note,
      p_amount: d.amount,
      p_estimate: d.estimate,
    });
    if (error) {
      if (isExtraWorkNotSwitchedOn(error)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
      const sentence = extraWorkSqlSentence(error.code);
      if (sentence) return NextResponse.json({ error: sentence }, { status: rpcStatus(error.code) });
      throw error;
    }
    const result = (data ?? {}) as { variation_id?: string | null; mistake_id?: string | null };
    const variationId = result.variation_id ?? null;
    const mistakeId = result.mistake_id ?? null;

    let invoiceId: string | null = null;
    let invoiceCreated = false;
    let warning: string | null = null;
    if (d.outcome === "charge" && variationId) {
      const placed = await putChargeOnInvoice(db, variationId, guard.userId);
      if (placed.ok) {
        invoiceId = placed.invoiceId;
        invoiceCreated = placed.created;
      } else {
        warning = placed.warning;
      }
    }
    return NextResponse.json({ ok: true, outcome: d.outcome, variationId, mistakeId, invoiceId, invoiceCreated, warning });
  } catch (err) {
    console.error("extra work decide error:", err);
    reportError(err, { route: "api/extra-work/decide" });
    return NextResponse.json({ error: "Couldn't save the decision. Try again." }, { status: 500 });
  }
}
