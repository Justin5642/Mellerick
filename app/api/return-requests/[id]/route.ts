import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { isMissingReturnTable } from "@/lib/return-visit";

// The office closes a return visit request (0138, a draft until applied):
// PATCH { status: "booked" | "dismissed" | "open" }. Written as the CALLER —
// RLS lets only office/admin update, and the 0138 trigger stamps who and when.

type Params = { params: Promise<{ id: string }> };

const STATUSES = new Set(["open", "booked", "dismissed"]);

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const body = (await request.json().catch(() => null)) as { status?: unknown } | null;
  if (!isUuid(id) || typeof body?.status !== "string" || !STATUSES.has(body.status)) {
    return NextResponse.json({ error: "Something was missing from the request. Try again." }, { status: 400 });
  }
  try {
    const supabase = await callerClient(request);
    const { data, error } = await supabase
      .from("job_return_requests")
      .update({ status: body.status })
      .eq("id", id)
      .select("id, status")
      .maybeSingle();
    if (error) {
      if (isMissingReturnTable(error)) {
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
