import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isOverheadMissing, parseOverheadItem } from "@/lib/overhead";
import { recordSnapshot } from "@/lib/overhead-data";

// Overhead line items (overhead calculator, overhead_items from 0142 — a
// draft, not applied yet). POST adds a line, PATCH changes one (rename,
// amount, notes, archive with active=false). Admin only, written as the
// CALLER so RLS (admin-only) decides too. Every change records a dated rate
// snapshot if the rates moved.

const notReady = () => NextResponse.json({ error: "The overhead calculator isn't switched on yet." }, { status: 409 });

export async function POST(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const parsed = parseOverheadItem(await request.json().catch(() => null), true);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const db = await callerClient(request);
    const { data, error } = await db
      .from("overhead_items")
      .insert({ ...parsed.item, updated_by: guard.userId })
      .select("id, category, name, annual_amount, notes, active, sort_order")
      .single();
    if (error) {
      if (isOverheadMissing(error.code)) return notReady();
      console.error("overhead item add failed:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't add the line. Try again." }, { status: 500 });
    }
    const snapshot = await recordSnapshot(db, guard.userId, `Added overhead line: ${parsed.item.name}`);
    return NextResponse.json({ item: data, snapshot });
  } catch (err) {
    console.error("overhead item add error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/overhead/items" });
    return NextResponse.json({ error: "Couldn't add the line. Try again." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireAdmin(request);
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = String(body?.id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Pick a line to change." }, { status: 400 });
  const { id: _id, ...rest } = body ?? {};
  void _id;
  const parsed = parseOverheadItem(rest, false);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const db = await callerClient(request);
    const { data, error } = await db
      .from("overhead_items")
      .update({ ...parsed.item, updated_by: guard.userId, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, category, name, annual_amount, notes, active, sort_order")
      .maybeSingle();
    if (error) {
      if (isOverheadMissing(error.code)) return notReady();
      console.error("overhead item update failed:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't save the line. Try again." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "That line no longer exists." }, { status: 404 });
    const snapshot = await recordSnapshot(db, guard.userId, `Changed overhead line: ${(data as { name: string }).name}`);
    return NextResponse.json({ item: data, snapshot });
  } catch (err) {
    console.error("overhead item update error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/overhead/items" });
    return NextResponse.json({ error: "Couldn't save the line. Try again." }, { status: 500 });
  }
}
