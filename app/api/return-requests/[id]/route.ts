import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { isMissingReturnPoColumn, isMissingReturnTable } from "@/lib/return-visit";

// The office closes a return visit request (0138, a draft until applied):
// PATCH { status: "booked" | "dismissed" | "open" }, or { poReceived: boolean }
// — the builder's PO for repair work came in (0140; the trigger stamps who and
// when). Written as the CALLER — RLS lets only office/admin update, and the
// 0138 trigger stamps who and when.

type Params = { params: Promise<{ id: string }> };

const STATUSES = new Set(["open", "booked", "dismissed"]);

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as { status?: unknown; poReceived?: unknown } | null;
  let patch: Record<string, unknown>;
  if (isUuid(id) && typeof body?.status === "string" && STATUSES.has(body.status)) patch = { status: body.status };
  else if (isUuid(id) && typeof body?.poReceived === "boolean") patch = { po_received_at: body.poReceived ? new Date().toISOString() : null };
  else return NextResponse.json({ error: "Something was missing from the request. Try again." }, { status: 400 });
  try {
    const supabase = await callerClient(request);
    const { data, error } = await supabase
      .from("job_return_requests")
      .update(patch)
      .eq("id", id)
      .select("id, status")
      .maybeSingle();
    if (error) {
      if (isMissingReturnTable(error) || ("po_received_at" in patch && isMissingReturnPoColumn(error))) {
        return NextResponse.json({ error: "Return visit requests aren't switched on yet." }, { status: 409 });
      }
      console.error("return-request update error:", error.code, error.message);
      return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Request not found." }, { status: 404 });
    return NextResponse.json({ request: data });
  } catch (err) {
    console.error("return-request update error:", err);
    reportError(err, { route: "api/return-requests" });
    return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  }
}
