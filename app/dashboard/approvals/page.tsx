export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import type { UnbilledVariation } from "@/components/approvals/unbilled-variations";
import { ApprovalsClient, type JobHoursSummary } from "@/components/approvals/approvals-client";
import { approvalHoursByJob, poLinesByJob, pricedPosByJob, type PoLineOption } from "@/lib/invoice-hours";
import Link from "next/link";
import { loadOfficeComments, type OfficeComment } from "@/lib/office-comments";
import { loadPoNeededByJob } from "@/lib/return-visit-data";
import { countExtraWorkWaiting } from "@/lib/extra-work-office";

export default async function ApprovalsPage() {
  const supabase = await createClient();

  // Loaded here, next to the database, in one parallel batch with the viewer's
  // role — this used to run in the browser after hydration, followed by a
  // separate auth + profiles round trip just to learn whether to show the
  // Approve button. Columns are the ones the list renders plus what approve()
  // copies onto the invoice (customer_id, customer_po, job_number, title).
  const [viewer, { data: jobs }, { data: pendingVariations }, { data: unbilledVariations }] = await Promise.all([
    getViewer(),
    supabase
      .from("jobs")
      .select("id, job_number, title, customer_id, customer_po, completion_notes, updated_at, overtime_category, overtime_reason, overtime_logged_at, customers(name), sites(suburb), overtime_logged_by_profile:profiles!jobs_overtime_logged_by_fkey(full_name)")
      .eq("status", "completed")
      .eq("admin_status", "pending")
      .order("updated_at", { ascending: false }),
    supabase
      .from("job_variations")
      .select("id, variation_type_id, custom_name, quantity, unit, description, variation_types(name), jobs(id, job_number, title, customers(name))")
      .eq("status", "pending_approval")
      .order("created_at", { ascending: false }),
    // Approved but not on an invoice yet — the "Variations to invoice" list.
    supabase
      .from("job_variations")
      .select("id, variation_type_id, custom_name, quantity, unit, total_amount, approved_at, logged_at, variation_types(name), jobs(id, job_number, title, customer_id, customers(name), invoices(id, invoice_number, status))")
      .in("status", ["approved", "auto_approved"])
      .is("invoice_id", null)
      .order("approved_at", { ascending: true, nullsFirst: true }),
  ]);

  if (!viewer) redirect("/login");

  // The hours each job will carry onto its invoice, so the office sees them
  // BEFORE approving (Justin, 14 Nov 2026). A failed read is shown on the job,
  // not swallowed: "no hours" and "could not check" must look different.
  const jobIds = (jobs ?? []).map((j: any) => j.id as string);
  // Same read the phone uses (GET /api/approvals/hours).
  const hoursByJob: Record<string, JobHoursSummary> = await approvalHoursByJob(supabase as any, jobIds);
  // Jobs with a builder PO already in the system: Approve allocates their work
  // to it instead of queuing an invoice (2 Dec 2026). A failed read shows the
  // plain button — the server decides either way.
  const poByJob: Record<string, string[]> = {};
  try {
    for (const [id, pos] of await pricedPosByJob(supabase as any, jobIds)) poByJob[id] = pos;
  } catch {
    /* plain label */
  }
  // Each job's PO lines, so hours logged to no cost centre can be put against
  // the right PO / cost centre before approving (2 Dec 2026). A failed read
  // just leaves the picker out.
  const poLinesForJob: Record<string, PoLineOption[]> = {};
  try {
    for (const [id, lines] of await poLinesByJob(supabase as any, jobIds)) poLinesForJob[id] = lines;
  } catch {
    /* no picker */
  }

  // Mistakes waiting for the office to cost and close (0119, a draft not applied yet) — office/admin.
  // Before 0119 (no status column) or on any error the banner is left out.
  const role = viewer.profile?.role ?? null;
  let openMistakes = 0;
  // Extra work waiting on the office (0144, a draft): OK requests and entries
  // not yet decided. 0 before 0144, or on a failed read (the queue page says why).
  let extraWork = 0;
  let extraWorkOk = 0;
  if (role === "office" || role === "admin") {
    const [{ count, error }, ew, ok] = await Promise.all([
      supabase.from("job_mistakes").select("id", { count: "exact", head: true }).neq("status", "closed"),
      countExtraWorkWaiting(supabase as any),
      supabase.from("extra_work_entries").select("id", { count: "exact", head: true }).is("outcome", null).eq("status", "waiting_ok"),
    ]);
    if (!error) openMistakes = count ?? 0;
    extraWork = ew ?? 0;
    if (!ok.error) extraWorkOk = ok.count ?? 0;
  }

  // Office comments — "what are we waiting on" (0140, a draft) — and repairs waiting on
  // a builder's PO, for the pending jobs and the jobs with variations to
  // invoice. Office/admin only; before 0140 the comments section hides.
  let commentsByJob: Record<string, OfficeComment[]> | null = null;
  let poNeededByJob: Record<string, number> = {};
  if (role === "office" || role === "admin") {
    const unbilledJobIds = ((unbilledVariations ?? []) as any[]).map((v) => v.jobs?.id).filter(Boolean) as string[];
    const allIds = [...jobIds, ...unbilledJobIds];
    [commentsByJob, poNeededByJob] = await Promise.all([
      loadOfficeComments(supabase as any, allIds),
      loadPoNeededByJob(supabase as any, allIds),
    ]);
  }

  return (
    <>
    {extraWork > 0 && (
      <div className={`mx-6 mt-6 rounded-lg border px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2 ${extraWorkOk > 0 ? "border-red-200 bg-red-50 text-red-900" : "border-violet-200 bg-violet-50 text-violet-900"}`}>
        <span>
          {extraWork} piece{extraWork === 1 ? "" : "s"} of extra work waiting on the office
          {extraWorkOk > 0 ? ` — ${extraWorkOk} waiting for an OK before they start` : ""}.
        </span>
        <Link href="/dashboard/extra-work" className="font-medium underline">
          Open extra work
        </Link>
      </div>
    )}
    {openMistakes > 0 && (
      <div className="mx-6 mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
        <span>
          {openMistakes} mistake{openMistakes === 1 ? "" : "s"} to review — cost them, record any money back and close them.
        </span>
        <Link href="/dashboard/reports/mistakes" className="font-medium underline">
          Review mistakes
        </Link>
      </div>
    )}
    <ApprovalsClient
      role={viewer.profile?.role ?? null}
      currentUserId={viewer.user.id}
      jobs={jobs ?? []}
      hoursByJob={hoursByJob}
      poByJob={poByJob}
      poLinesByJob={poLinesForJob}
      pendingVariations={pendingVariations ?? []}
      unbilledVariations={(unbilledVariations ?? []) as unknown as UnbilledVariation[]}
      commentsByJob={commentsByJob}
      poNeededByJob={poNeededByJob}
    />
    </>
  );
}
