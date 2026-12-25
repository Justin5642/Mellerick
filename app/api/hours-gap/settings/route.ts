import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";

// The hours gap report's two settings (0145 — a draft). Written as the CALLER,
// so the database decides: the flag % is admin-only by RLS, the on-cost % is
// director-only (is_director_caller()). A write RLS filters out changes no
// row — answered as "not allowed".

function pctOf(v: unknown, max: number): number | null | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null;
}

export async function PATCH(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as { flagPct?: unknown; onCostPct?: unknown } | null;
  const flagPct = pctOf(body?.flagPct, 100);
  const onCostPct = pctOf(body?.onCostPct, 200);
  if (flagPct === null || onCostPct === null || (flagPct === undefined && onCostPct === undefined)) {
    return NextResponse.json({ error: "Enter a percentage." }, { status: 400 });
  }

  const db = await callerClient(request);
  const stamp = new Date().toISOString();
  if (flagPct !== undefined) {
    const { data, error } = await db.from("hours_gap_settings").update({ flag_pct: flagPct, updated_at: stamp }).eq("id", true).select("id");
    if (error) {
      console.error("hours gap settings: flag failed", error.message);
      return NextResponse.json({ error: "Couldn't save the setting." }, { status: 500 });
    }
    if (!data?.length) return NextResponse.json({ error: "Only an admin can change the flag." }, { status: 403 });
  }
  if (onCostPct !== undefined) {
    const { data, error } = await db.from("hours_gap_director_settings").update({ on_cost_pct: onCostPct, updated_at: stamp }).eq("id", true).select("id");
    if (error) {
      console.error("hours gap settings: on-cost failed", error.message);
      return NextResponse.json({ error: "Couldn't save the setting." }, { status: 500 });
    }
    if (!data?.length) return NextResponse.json({ error: "Only the director can change the on-cost." }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
