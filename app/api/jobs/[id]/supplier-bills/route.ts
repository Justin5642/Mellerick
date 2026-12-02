import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { loadBills } from "@/lib/unallocated-bills";
import { firstReason, matchesSearch, SEARCH_LIMIT, type JobRefs } from "@/lib/job-supplier-bills";

// The job page's "Supplier bills" tab (office/admin). Lists, for ONE job:
//   assigned  — Xero bills the office has put on this job (0106);
//   suggested — Xero bills no job claims yet whose reference / number quote
//               this job (its number, its supplier POs, its builder PO);
//   emailed   — emailed supplier invoices waiting for review (0124) that
//               quote this job, or that the import already tied to it;
//   results   — `?q=` search over unclaimed Xero bills and waiting emails.
// Every read runs as the CALLER (RLS: these tables are office/admin only).
// Assigning goes through the existing routes; nothing is written here.

type Ctx = { params: Promise<{ id: string }> };
const ROUTE = "api/jobs/supplier-bills";
const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

interface EmailedRow {
  id: string;
  doc_kind: string | null;
  file_name: string | null;
  supplier_name: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  amount_ex_gst: number | string | null;
  po_refs: string[] | null;
  job_refs: string[] | null;
  job_id: string | null;
  vendor_order_id: string | null;
  review_reason: string | null;
  storage_path: string | null;
  created_at: string;
}

export async function GET(request: NextRequest, { params }: Ctx) {
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const db = await callerClient(request);

  try {
    const [jobRes, ordersRes, posRes] = await Promise.all([
      db.from("jobs").select("id, job_number, customer_po").eq("id", id).maybeSingle(),
      db.from("vendor_orders").select("id, po_number, vendor_name, status, invoice_number, xero_bill_id").eq("job_id", id).order("po_number"),
      db.from("purchase_orders").select("po_number").eq("job_id", id),
    ]);
    if (jobRes.error || ordersRes.error || posRes.error) {
      reportError(jobRes.error ?? ordersRes.error ?? posRes.error, { route: ROUTE, step: "job" });
      return NextResponse.json({ error: "Could not load the job." }, { status: 500 });
    }
    const job = jobRes.data;
    if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });

    const orders = ordersRes.data ?? [];
    const refs: JobRefs = {
      jobNumber: job.job_number,
      supplierPos: orders.map((o) => o.po_number).filter(Boolean),
      builderPos: [job.customer_po, ...(posRes.data ?? []).map((p) => p.po_number)].filter((p): p is string => !!p && !/^SIMPRO-/i.test(p)),
    };
    // Supplier POs a bill can still go on: not cancelled, no invoice yet.
    const openOrders = orders
      .filter((o) => o.status !== "cancelled" && !o.invoice_number && !o.xero_bill_id)
      .map((o) => ({ poNumber: o.po_number, supplier: o.vendor_name }));

    // ---- Xero bills (0105 / 0106)
    let xeroReady = true;
    let assigned: unknown[] = [];
    let suggested: unknown[] = [];
    let xeroResults: unknown[] = [];
    const loaded = await loadBills(db, 24);
    if (!loaded.ok) {
      if (!loaded.tablesMissing) {
        reportError(new Error(loaded.error), { route: ROUTE, step: "bills" });
        return NextResponse.json({ error: "Could not load the Xero bills." }, { status: 500 });
      }
      xeroReady = false;
    } else {
      const allocs = await db.from("xero_bill_allocations").select("xero_invoice_id, allocated_at").eq("job_id", id).eq("kind", "job");
      if (allocs.error && !missing(allocs.error)) {
        reportError(allocs.error, { route: ROUTE, step: "allocations" });
        return NextResponse.json({ error: "Could not load the Xero bills." }, { status: 500 });
      }
      const mine = new Set((allocs.data ?? []).map((a) => a.xero_invoice_id));
      const shape = (b: (typeof loaded.bills)[number], reason: string | null = null) => ({
        id: b.xero_invoice_id,
        supplier: b.contact_name,
        invoiceNumber: b.invoice_number,
        reference: b.reference,
        date: b.invoice_date,
        amount: b.sub_total,
        status: b.status,
        referenced: b.cls === "referenced",
        reason,
      });
      assigned = loaded.bills.filter((b) => mine.has(b.xero_invoice_id)).map((b) => shape(b));
      // Unclaimed = unallocated, or only "referenced" (a reference the office hasn't confirmed).
      const open = loaded.bills.filter((b) => b.cls === "unallocated" || b.cls === "referenced");
      suggested = open
        .map((b) => ({ b, reason: firstReason([b.reference, b.invoice_number], refs) }))
        .filter((x) => x.reason)
        .sort((a, b) => (b.b.invoice_date ?? "").localeCompare(a.b.invoice_date ?? ""))
        .map((x) => shape(x.b, x.reason));
      if (q) {
        xeroResults = open
          .filter((b) => matchesSearch(q, { contact: b.contact_name, invoiceNumber: b.invoice_number, reference: b.reference, amount: b.sub_total }))
          .sort((a, b) => (b.invoice_date ?? "").localeCompare(a.invoice_date ?? ""))
          .slice(0, SEARCH_LIMIT)
          .map((b) => shape(b));
      }
    }

    // ---- Emailed invoices waiting for review (0124)
    let emailReady = true;
    let emailed: unknown[] = [];
    let emailResults: unknown[] = [];
    const em = await db
      .from("gmail_supplier_invoices")
      .select("id, doc_kind, file_name, supplier_name, invoice_number, invoice_date, amount_ex_gst, po_refs, job_refs, job_id, vendor_order_id, review_reason, storage_path, created_at")
      .eq("status", "needs_review")
      .order("created_at", { ascending: false })
      .limit(500);
    if (em.error) {
      if (!missing(em.error)) {
        reportError(em.error, { route: ROUTE, step: "emailed" });
        return NextResponse.json({ error: "Could not load the emailed invoices." }, { status: 500 });
      }
      emailReady = false;
    } else {
      const rows = (em.data ?? []) as EmailedRow[];
      const pick = rows
        .map((r) => ({
          r,
          reason: r.job_id === id ? "the import matched this job" : firstReason([...(r.po_refs ?? []), ...(r.job_refs ?? []), r.invoice_number], refs),
        }))
        .filter((x) => x.reason);
      const searched = q
        ? rows.filter((r) => matchesSearch(q, { contact: r.supplier_name, invoiceNumber: r.invoice_number, reference: [...(r.po_refs ?? []), ...(r.job_refs ?? [])].join(" "), amount: r.amount_ex_gst == null ? null : Number(r.amount_ex_gst) })).slice(0, SEARCH_LIMIT)
        : [];
      const paths = [...pick.map((x) => x.r), ...searched].map((r) => r.storage_path).filter((p): p is string => !!p);
      const urls: Record<string, string> = {};
      if (paths.length) {
        const signed = await db.storage.from("supplier-invoices").createSignedUrls([...new Set(paths)], 3600);
        for (const s of signed.data ?? []) if (s.path && s.signedUrl && !s.error) urls[s.path] = s.signedUrl;
      }
      const shape = (r: EmailedRow, reason: string | null) => ({
        id: r.id,
        kind: r.doc_kind,
        fileName: r.file_name,
        supplier: r.supplier_name,
        invoiceNumber: r.invoice_number,
        date: r.invoice_date,
        amount: r.amount_ex_gst == null ? null : Number(r.amount_ex_gst),
        refs: [...(r.po_refs ?? []), ...(r.job_refs ?? [])],
        reviewReason: r.review_reason,
        fileUrl: r.storage_path ? urls[r.storage_path] ?? null : null,
        reason,
      });
      emailed = pick.map((x) => shape(x.r, x.reason));
      emailResults = searched.map((r) => shape(r, null));
    }

    return NextResponse.json({
      jobNumber: job.job_number,
      openOrders,
      xeroReady,
      emailReady,
      assigned,
      suggested,
      emailed,
      results: q ? { xero: xeroResults, emailed: emailResults } : null,
    });
  } catch (err) {
    reportError(err, { route: ROUTE });
    return NextResponse.json({ error: "Could not load the supplier bills." }, { status: 500 });
  }
}
