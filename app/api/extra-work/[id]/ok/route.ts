import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { extraWorkSqlSentence, isExtraWorkNotSwitchedOn } from "@/lib/extra-work";
import { EXTRA_WORK_NOT_ON, isUuid, parseOkBody } from "@/lib/extra-work-office";

// The office answers an "OK first" request (0144, a draft): body
// { answer: "ok" | "refused", note? }. Office/admin only; written AS THE
// CALLER — 0144's guard stamps who answered and when, and its push tells the
// person who asked. Only an entry still waiting for an OK can be answered.

type Ctx = { params: Promise<{ id: string }> };
const NOT_FOUND = "That extra work entry wasn't found.";

export async function POST(request: NextRequest, { params }: Ctx) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  const parsed = parseOkBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const db = await callerClient(request);
    const { data, error } = await db
      .from("extra_work_entries")
      .update({ status: parsed.value.status, ok_reply_note: parsed.value.note })
      .eq("id", id)
      .eq("status", "waiting_ok")
      .is("outcome", null)
      .select("id, status");
    if (error) {
      if (isExtraWorkNotSwitchedOn(error)) return NextResponse.json({ error: EXTRA_WORK_NOT_ON }, { status: 409 });
      const sentence = extraWorkSqlSentence(error.code);
      if (sentence) return NextResponse.json({ error: sentence }, { status: 400 });
      throw error;
    }
    if ((data ?? []).length === 0) {
      const { data: row } = await db.from("extra_work_entries").select("id, status").eq("id", id).maybeSingle();
      if (!row) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      return NextResponse.json({ error: "This request has already been answered. Refresh to see it." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, status: parsed.value.status });
  } catch (err) {
    console.error("extra work OK error:", err);
    reportError(err, { route: "api/extra-work/ok" });
    return NextResponse.json({ error: "Couldn't save the answer. Try again." }, { status: 500 });
  }
}
