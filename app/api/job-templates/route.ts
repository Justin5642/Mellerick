import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { TEMPLATE_SELECT, isTemplatesMissing, parseTemplateBody, templateFromRow, templateWriteError } from "@/lib/job-templates";

// Job templates (Justin, 1 Dec 2026 — "Job template for Luxton jobs").
// GET lists them (Settings → Job templates; New Job's "Start from template"
// asks ?active=1), POST saves a new one. Office/admin only, every read and
// write as the CALLER (RLS from 0128, a draft until applied, decides too), fixed sentences. Before 0128 is
// applied GET answers { ready: false } and POST 409 "not switched on yet".

export async function GET(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  try {
    const supabase = await callerClient(request);
    let q = supabase.from("job_templates").select(TEMPLATE_SELECT).order("name");
    if (request.nextUrl.searchParams.get("active") === "1") q = q.eq("is_active", true);
    const { data, error } = await q;
    if (error) {
      if (isTemplatesMissing(error.code)) return NextResponse.json({ ready: false, templates: [] });
      throw error;
    }
    return NextResponse.json({ ready: true, templates: (data ?? []).map((r) => templateFromRow(r as never)) });
  } catch (err) {
    console.error("job templates list error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/job-templates" });
    return NextResponse.json({ error: "Couldn't load the job templates. Try again." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const parsed = parseTemplateBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const supabase = await callerClient(request);
    const { data, error } = await supabase.rpc("save_job_template", parsed.rpc);
    if (error) {
      const e = templateWriteError(error);
      if (e.status === 500) console.error("job template save failed:", error.code, error.message);
      return NextResponse.json({ error: e.error }, { status: e.status });
    }
    return NextResponse.json({ id: data });
  } catch (err) {
    console.error("job template save error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/job-templates" });
    return NextResponse.json({ error: "Couldn't save the template. Try again." }, { status: 500 });
  }
}
