import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { DESCRIPTION_MAX, isUuid, linesFromJobPos, parseTemplateBody, templateWriteError } from "@/lib/job-templates";

// "Save as template" on a job page (job templates, 1 Dec 2026): a new job
// template from this job — its customer, job type, priority, description and
// its PO lines tagged with a company cost centre (stage name, allowed hours,
// allocated amount). Office/admin, every read and write as the CALLER, fixed
// sentences. Body: { name, titlePattern?, includeCustomer? (default true), id? }.

const NOT_FOUND = "That job isn't there any more.";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id: jobId } = await params;
  if (!isUuid(jobId)) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  try {
    const supabase = await callerClient(request);
    const { data: job, error: jobError } = await supabase
      .from("jobs")
      .select("id, customer_id, job_type, priority, description")
      .eq("id", jobId)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!job) return NextResponse.json({ error: NOT_FOUND }, { status: 404 });

    const [{ data: pos, error: posError }, { data: centres, error: centresError }] = await Promise.all([
      supabase
        .from("purchase_orders")
        .select("id, created_at, po_cost_centers(name, cost_centre_id, allocated_hours, allocated_amount, sort_order)")
        .eq("job_id", jobId)
        .order("created_at", { ascending: true }),
      supabase.from("cost_centres").select("id, name"),
    ]);
    if (posError) throw posError;
    if (centresError) throw centresError;
    type Line = { name: string | null; cost_centre_id: string | null; allocated_hours: number | null; allocated_amount: number | null; sort_order: number | null };
    const poLines = ((pos ?? []) as { po_cost_centers?: Line[] | null }[]).flatMap((po) =>
      [...(po.po_cost_centers ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    );
    const { lines, skipped } = linesFromJobPos(poLines, new Map((centres ?? []).map((c: { id: string; name: string }) => [c.id, c.name])));

    const parsed = parseTemplateBody({
      id: body.id,
      name: body.name,
      titlePattern: body.titlePattern,
      customerId: body.includeCustomer === false ? null : job.customer_id,
      jobType: job.job_type,
      priority: job.priority,
      description: typeof job.description === "string" ? job.description.slice(0, DESCRIPTION_MAX) : null,
      lines,
    });
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const { data, error } = await supabase.rpc("save_job_template", parsed.rpc);
    if (error) {
      const e = templateWriteError(error);
      if (e.status === 500) console.error("save as template failed:", error.code, error.message);
      return NextResponse.json({ error: e.error }, { status: e.status });
    }
    return NextResponse.json({ id: data, lines: lines.length, skipped });
  } catch (err) {
    console.error("save as template error:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/jobs/save-as-template" });
    return NextResponse.json({ error: "Couldn't save the template. Try again." }, { status: 500 });
  }
}
