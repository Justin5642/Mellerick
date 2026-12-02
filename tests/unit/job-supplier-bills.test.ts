import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { matchReason, matchesSearch, firstReason, type JobRefs } from "@/lib/job-supplier-bills";

// The job page's Supplier bills tab (2 Dec 2026): which unclaimed bills look
// like this job's, the search, and the route (office/admin, as the caller).

const refs: JobRefs = { jobNumber: 2542, supplierPos: ["PO-1001", "PO-1017"], builderPos: ["4500123", "2542-1"] };

describe("matchReason", () => {
  it("finds our supplier PO numbers", () => {
    expect(matchReason("PO-1001", refs)).toBe("quotes PO-1001");
    expect(matchReason("Your order po 1017 thanks", refs)).toBe("quotes PO-1017");
    expect(matchReason("PO-10011", refs)).toBeNull();
  });
  it("finds the job number in its usual shapes", () => {
    for (const t of ["Job 2542", "JOB-2542", "#2542", "2542", "2542-3", "Lot 5 / 2542-1"]) expect(matchReason(t, refs)).toBe("quotes job #2542");
    expect(matchReason("12542", refs)).toBeNull();
    expect(matchReason("Invoice 25420", refs)).toBeNull();
  });
  it("finds a builder PO printed whole", () => {
    expect(matchReason("Order 4500123", refs)).toBe("quotes builder PO 4500123");
    expect(matchReason("45001234", refs)).toBeNull();
  });
  it("is null for nothing", () => {
    expect(matchReason(null, refs)).toBeNull();
    expect(firstReason([null, "", "Materials"], refs)).toBeNull();
    expect(firstReason([null, "JOB-2542"], refs)).toBe("quotes job #2542");
  });
});

describe("matchesSearch", () => {
  const bill = { contact: "Reece Plumbing", invoiceNumber: "INV-778", reference: "PO-1001", amount: 412.5 };
  it("matches every word against supplier, number and reference", () => {
    expect(matchesSearch("reece 778", bill)).toBe(true);
    expect(matchesSearch("reece boral", bill)).toBe(false);
  });
  it("matches a dollar amount within 50c", () => {
    expect(matchesSearch("$412", bill)).toBe(true);
    expect(matchesSearch("412.50", bill)).toBe(true);
    expect(matchesSearch("$500", bill)).toBe(false);
  });
  it("needs a query", () => expect(matchesSearch("  ", bill)).toBe(false));
});

// ---------------------------------------------------------------- route
const guard = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => guard(...a) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));
const adminConstructed = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { adminConstructed(); return {}; } }));

const bill = (id: string, extra: Record<string, unknown>) => ({
  xero_invoice_id: id, invoice_number: `INV-${id}`, reference: null, contact_name: "Reece", status: "AUTHORISED", invoice_date: "2026-11-20", sub_total: 100, cls: "unallocated", ...extra,
});
let bills: unknown[] = [];
vi.mock("@/lib/unallocated-bills", () => ({ loadBills: async () => ({ ok: true, bills }) }));

let tables: Record<string, unknown[]> = {};
function client() {
  return {
    storage: { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://x/${p}`, error: null })) }) }) },
    from(table: string) {
      const filters: [string, unknown][] = [];
      const rows = () => {
        let r = tables[table] ?? [];
        for (const [c, v] of filters) r = r.filter((x) => (x as Record<string, unknown>)[c] === v);
        return r;
      };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => (filters.push([c, v]), chain);
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res);
      return chain;
    },
  };
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => client() }));

import { GET } from "@/app/api/jobs/[id]/supplier-bills/route";
const JOB = "33333333-3333-4333-8333-333333333333";
const call = (q = "") =>
  GET(new NextRequest(`http://x/api/jobs/${JOB}/supplier-bills${q ? `?q=${encodeURIComponent(q)}` : ""}`), { params: Promise.resolve({ id: JOB }) });

describe("GET /api/jobs/[id]/supplier-bills", () => {
  beforeEach(() => {
    guard.mockReset();
    guard.mockResolvedValue({ ok: true, userId: "office-1", role: "office" });
    adminConstructed.mockReset();
    bills = [
      bill("a", { reference: "PO-1001" }),
      bill("b", { reference: "Materials" }),
      bill("c", { reference: "JOB-2542", cls: "referenced" }),
      bill("d", { reference: "PO-1001", cls: "crm" }),
      bill("e", { reference: "whatever", cls: "manual" }),
    ];
    tables = {
      jobs: [{ id: JOB, job_number: 2542, customer_po: "4500123" }],
      vendor_orders: [
        { id: "o1", job_id: JOB, po_number: "PO-1001", vendor_name: "Reece", status: "ordered", invoice_number: null, xero_bill_id: null },
        { id: "o2", job_id: JOB, po_number: "PO-1002", vendor_name: "Boral", status: "received", invoice_number: "B-1", xero_bill_id: null },
      ],
      purchase_orders: [{ job_id: JOB, po_number: "2542-1" }],
      xero_bill_allocations: [{ xero_invoice_id: "e", job_id: JOB, kind: "job" }],
      gmail_supplier_invoices: [
        { id: "m1", status: "needs_review", doc_kind: "invoice", supplier_name: "Boral", invoice_number: "Z9", po_refs: ["2542-1"], job_refs: [], job_id: null, storage_path: "gmail/1.pdf", amount_ex_gst: 50 },
        { id: "m2", status: "needs_review", doc_kind: "invoice", supplier_name: "Other", invoice_number: "Q1", po_refs: ["PO-7777"], job_refs: [], job_id: null, storage_path: null, amount_ex_gst: 10 },
      ],
    };
  });

  it("refuses anyone but office/admin", async () => {
    guard.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await call()).status).toBe(403);
  });

  it("lists bills on this job, bills that quote it, and emailed ones — as the caller", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.assigned.map((b: { id: string }) => b.id)).toEqual(["e"]);
    expect(body.suggested.map((b: { id: string }) => b.id).sort()).toEqual(["a", "c"]);
    expect(body.suggested.find((b: { id: string }) => b.id === "c").referenced).toBe(true);
    expect(body.emailed.map((b: { id: string }) => b.id)).toEqual(["m1"]);
    expect(body.emailed[0].fileUrl).toBe("https://x/gmail/1.pdf");
    expect(body.openOrders).toEqual([{ poNumber: "PO-1001", supplier: "Reece" }]);
    expect(body.results).toBeNull();
    expect(adminConstructed).not.toHaveBeenCalled();
  });

  it("searches unclaimed bills and waiting emails", async () => {
    const body = await (await call("materials")).json();
    expect(body.results.xero.map((b: { id: string }) => b.id)).toEqual(["b"]);
    const other = await (await call("other")).json();
    expect(other.results.emailed.map((b: { id: string }) => b.id)).toEqual(["m2"]);
  });

  it("404s an unknown job", async () => {
    tables.jobs = [];
    expect((await call()).status).toBe(404);
  });
});
