import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid, parseTemplateBody, templateWriteError } from "@/lib/job-templates";

// One job template: PATCH saves it (the whole template, or just { isActive }),
// DELETE removes it with its lines. Office/admin, as the CALLER, fixed sentences.

const NOT_FOUND = "That template isn't there any more.";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  try {
    const supabase = await callerClient(request);
    const onlyActive = Object.keys(body).length === 1 && typeof body.isActive === "boolean";
    if (onlyActive) {
      const { data, error } = await supabase.from("job_templates").update({ is_active: body.isActive }).eq("id", id).select("id");
      if (error) {
        const e = templateWriteError(error);
        if (e.status === 500) console.error("job template update failed:", error.code, error.message);
        return NextResponse.json({ error: e.error }, { status: e.status });
      }
      if (!data || data.length === 0) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
      return NextResponse.json({ id });
    }
    const parsed = parseTemplateBody(body, id);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { data: existing, error: readError } = await supabase.from("job_templates").select("id").eq("id", id).maybeSingle();
    if (readError) {
      const e = templateWriteError(readError);
      if (e.status === 500) throw readError;
      return NextResponse.json({ error: e.error }, { status: e.status });
    }
    if (!existing) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
    const { error } = await supabase.rpc("save_job_template", parsed.rpc);
    if (error) {
      const e = templateWriteError(error);
      if (e.status === 500) console.error("job template save failed:", error.code, error.message);
      return NextResponse.json({ error: e.error }, { status: e.status });
    }
    return NextResponse.json({ id });
  } catch (err) {
    console.error("job template update error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/job-templates/[id]" });
    return NextResponse.json({ error: "Couldn't save the template. Try again." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  try {
    const supabase = await callerClient(request);
    const { error } = await supabase.from("job_templates").delete().eq("id", id);
    if (error) {
      const e = templateWriteError(error);
      if (e.status === 500) {
        console.error("job template delete failed:", error.code, error.message);
        return NextResponse.json({ error: "Couldn't delete the template. Try again." }, { status: 500 });
      }
      return NextResponse.json({ error: e.error }, { status: e.status });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("job template delete error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/job-templates/[id]" });
    return NextResponse.json({ error: "Couldn't delete the template. Try again." }, { status: 500 });
  }
}
