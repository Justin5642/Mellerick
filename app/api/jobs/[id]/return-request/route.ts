import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushToUser } from "@/lib/push";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { isMissingReturnPoColumn, isMissingReturnTable, returnRequestSummary, validateReturnRequest } from "@/lib/return-visit";

// "Someone needs to come back" (Justin, 4 Dec 2026; migration 0138, a draft
// until applied). The phone's Finish for today queues this through its outbox
// (`return-request` side effect), so it lands when there is signal.
//
//   POST { id, reason, wantedOn, note, poNeeded? } → one job_return_requests row
//   (poNeeded = repair work waiting on the builder's PO, 0140; dropped and
//   retried without when the column isn't there yet)
//
// The row is written as the CALLER (RLS: the crew on their own jobs, or
// office/admin). `id` is the phone's client id, so a retried POST is answered
// as saved and pushes nothing twice. On a new request the active office/admin
// staff (not the caller) get a push — read with the service role only after
// the caller's own insert succeeded. A failed push never fails the request.
// No money.

type Params = { params: Promise<{ id: string }> };

const RETURN_SENTENCES = {
  badRequest: "Something was missing from the request. Try again.",
  notAllowed: "You can only ask for a return visit on a job you're on.",
  notSwitchedOn: "Return visit requests aren't switched on yet — ring the office instead.",
  failed: "Couldn't send that to the office. Try again.",
} as const;

export async function POST(request: NextRequest, { params }: Params) {
  const { id: jobId } = await params;
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;
  const callerId = guard.userId;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !isUuid(jobId) || !isUuid(body.id)) {
    return NextResponse.json({ error: RETURN_SENTENCES.badRequest }, { status: 400 });
  }
  const v = validateReturnRequest({ reason: body.reason, wantedOn: body.wantedOn, note: body.note, poNeeded: body.poNeeded });
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  try {
    const supabase = await callerClient(request);
    const row: Record<string, unknown> = { id: body.id, job_id: jobId, reason: v.reason, wanted_on: v.wantedOn, note: v.note };
    if (v.poNeeded) row.po_needed = true;
    let { error } = await supabase.from("job_return_requests").insert(row);
    if (error && v.poNeeded && isMissingReturnPoColumn(error)) {
      delete row.po_needed;
      ({ error } = await supabase.from("job_return_requests").insert(row));
    }
    if (error) {
      if (error.code === "23505") return NextResponse.json({ ok: true, replay: true });
      if (isMissingReturnTable(error)) return NextResponse.json({ error: RETURN_SENTENCES.notSwitchedOn }, { status: 409 });
      if (error.code === "42501" || error.code === "23503") {
        return NextResponse.json({ error: RETURN_SENTENCES.notAllowed }, { status: 403 });
      }
      if (error.code === "23514") return NextResponse.json({ error: RETURN_SENTENCES.badRequest }, { status: 400 });
      console.error("return-request insert error:", error.code, error.message);
      reportError(new Error(`return request insert failed (${error.code ?? "no code"})`), { route: "api/jobs/return-request" });
      return NextResponse.json({ error: RETURN_SENTENCES.failed }, { status: 500 });
    }

    await notifyOffice(jobId, callerId ?? null, { reason: v.reason, wanted_on: v.wantedOn, note: v.note, po_needed: v.poNeeded });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("return-request error:", err);
    reportError(err, { route: "api/jobs/return-request" });
    return NextResponse.json({ error: RETURN_SENTENCES.failed }, { status: 500 });
  }
}

async function notifyOffice(jobId: string, callerId: string | null, r: { reason: string; wanted_on: string | null; note: string | null; po_needed: boolean }) {
  try {
    const admin = createAdminClient();
    const [{ data: job }, { data: staff }] = await Promise.all([
      admin.from("jobs").select("job_number, title").eq("id", jobId).maybeSingle(),
      admin.from("profiles").select("id, full_name, role, is_active"),
    ]);
    const people = (staff ?? []) as { id: string; full_name: string | null; role: string | null; is_active: boolean | null }[];
    const who = people.find((p) => p.id === callerId)?.full_name?.trim() || "A technician";
    const j = job as { job_number: number | null; title: string | null } | null;
    const jobLabel = j?.job_number != null ? `#${j.job_number}` : "a job";
    const body = `${who}: ${returnRequestSummary(r)}`;
    const push = {
      title: `Return visit needed — ${jobLabel}${j?.title ? ` ${j.title}` : ""}`.slice(0, 120),
      body: body.length > 150 ? `${body.slice(0, 149)}…` : body,
      data: { type: "return_visit", jobId },
    };
    const office = people.filter((p) => (p.role === "office" || p.role === "admin") && p.is_active !== false && p.id !== callerId);
    for (const p of office) {
      try {
        await sendPushToUser(admin, p.id, push);
      } catch (err) {
        console.error("return-request push failed:", err instanceof Error ? err.message : err);
      }
    }
  } catch (err) {
    console.error("return-request notify failed:", err);
    reportError(err, { route: "api/jobs/return-request", step: "notify" });
  }
}
