import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  clientApprovalDocPath,
  extraWorkDocketPath,
  extraWorkReport,
  parseClientApproval,
  parseDecideBody,
  parseOkBody,
  pickDraftInvoice,
  sniffApprovalDoc,
  sniffImage,
  timeByEntry,
} from "@/lib/extra-work-office";

// Extra work, the office side (0144, a draft). Pure helpers, then the four
// routes against an in-memory database. Every route must act AS THE CALLER
// (callerClient) — only the docket route may reach for the service role, and
// only after reading the entry as the caller.

// ---------------------------------------------------------------------------
// Pure
// ---------------------------------------------------------------------------

describe("parseDecideBody", () => {
  it("needs a known outcome", () => {
    expect(parseDecideBody({ outcome: "bill" }).ok).toBe(false);
    expect(parseDecideBody(null).ok).toBe(false);
  });
  it("charge needs an amount > 0, rounded to cents", () => {
    expect(parseDecideBody({ outcome: "charge", note: "x" })).toEqual({ ok: false, error: "Enter the amount to charge." });
    const r = parseDecideBody({ outcome: "charge", note: "Extra pit", amount: "$1,234.567" });
    expect(r).toEqual({ ok: true, value: { outcome: "charge", note: "Extra pit", amount: 1234.57, estimate: null } });
  });
  it("absorb needs a reason; amounts are dropped for other outcomes", () => {
    expect(parseDecideBody({ outcome: "absorb", note: "  " }).ok).toBe(false);
    expect(parseDecideBody({ outcome: "absorb", note: "goodwill", amount: 50 })).toEqual({ ok: true, value: { outcome: "absorb", note: "goodwill", amount: null, estimate: null } });
    expect(parseDecideBody({ outcome: "variation", note: "x", estimate: "300" })).toEqual({ ok: true, value: { outcome: "variation", note: "x", amount: null, estimate: 300 } });
    expect(parseDecideBody({ outcome: "variation", estimate: "-1" }).ok).toBe(false);
    expect(parseDecideBody({ outcome: "charge", amount: "abc" }).ok).toBe(false);
  });
});

describe("parseOkBody", () => {
  it("maps the answer to the status, reply optional", () => {
    expect(parseOkBody({ answer: "ok" })).toEqual({ ok: true, value: { status: "ok_given", note: null } });
    expect(parseOkBody({ answer: "refused", note: " no " })).toEqual({ ok: true, value: { status: "ok_refused", note: "no" } });
    expect(parseOkBody({ answer: "maybe" }).ok).toBe(false);
    expect(parseOkBody({ answer: "ok", note: "x".repeat(501) }).ok).toBe(false);
  });
});

describe("pickDraftInvoice", () => {
  it("takes the newest ordinary draft not in Xero, else null", () => {
    expect(
      pickDraftInvoice([
        { id: "sent", status: "sent", created_at: "2026-12-10" },
        { id: "old", status: "draft", created_at: "2026-12-01" },
        { id: "new", status: "draft", created_at: "2026-12-05" },
        { id: "xero", status: "draft", xero_invoice_id: "X", created_at: "2026-12-09" },
        { id: "claim", status: "draft", is_progress_claim: true, created_at: "2026-12-09" },
      ])
    ).toBe("new");
    expect(pickDraftInvoice([{ id: "c", status: "cancelled" }])).toBeNull();
  });
});

describe("timeByEntry", () => {
  it("sums closed work time per entry, counts the running ones, ignores travel", () => {
    const m = timeByEntry([
      { extra_work_id: "a", hours: 1.5, clock_out: "x", entry_type: "work" },
      { extra_work_id: "a", hours: "0.25", clock_out: "x", entry_type: "work" },
      { extra_work_id: "a", hours: null, clock_out: null, entry_type: "work" },
      { extra_work_id: "a", hours: 9, clock_out: "x", entry_type: "travel" },
      { extra_work_id: null, hours: 3, clock_out: "x" },
    ]);
    expect(m.get("a")).toEqual({ hours: 1.75, running: 1 });
    expect(m.size).toBe(1);
  });
});

describe("extraWorkReport", () => {
  it("sums each decided month and the waiting lists", () => {
    const r = extraWorkReport({
      months: ["2026-12", "2026-11"],
      undecided: 3,
      entries: [
        { id: "c1", outcome: "charge", outcome_at: "2026-12-03T01:00:00Z", created_at: "2026-12-01T00:00:00Z", variation_id: "v1", mistake_id: null },
        { id: "c2", outcome: "charge", outcome_at: "2026-11-30T15:00:00Z", created_at: "2026-11-30T00:00:00Z", variation_id: "v2", mistake_id: null }, // 1 Dec in Melbourne
        { id: "a1", outcome: "absorb", outcome_at: "2026-11-10T01:00:00Z", created_at: "2026-11-10T00:00:00Z", variation_id: null, mistake_id: null, started_at: "2026-11-10T00:00:00Z", finished_at: "2026-11-10T02:00:00Z" },
        { id: "a2", outcome: "absorb", outcome_at: "2026-11-11T01:00:00Z", created_at: "2026-11-11T00:00:00Z", variation_id: null, mistake_id: null },
        { id: "r1", outcome: "rework", outcome_at: "2026-11-12T01:00:00Z", created_at: "2026-11-12T00:00:00Z", variation_id: null, mistake_id: "m1" },
        { id: "w1", outcome: "variation", outcome_at: "2026-11-13T01:00:00Z", created_at: "2026-11-13T00:00:00Z", variation_id: "v3", mistake_id: null },
        { id: "w2", outcome: "variation", outcome_at: "2026-11-13T01:00:00Z", created_at: "2026-11-13T00:00:00Z", variation_id: "v4", mistake_id: null },
        { id: "old", outcome: "charge", outcome_at: "2025-01-01T01:00:00Z", created_at: "2025-01-01T00:00:00Z", variation_id: "v1", mistake_id: null },
        { id: "open", outcome: null, outcome_at: null, created_at: "2026-12-01T00:00:00Z", variation_id: null, mistake_id: null },
      ],
      variations: new Map([
        ["v1", { id: "v1", status: "approved", total_amount: 450 }],
        ["v2", { id: "v2", status: "approved", total_amount: "100.10" }],
        ["v3", { id: "v3", status: "pending_approval", total_amount: null, client_approved_at: null }],
        ["v4", { id: "v4", status: "approved", total_amount: 99, client_approved_at: "2026-11-20" }],
      ]),
      hoursByEntry: new Map([["a2", 3.5]]),
      mistakeCost: new Map([["m1", { gross: 210, hiddenHours: 0 }]]),
    });
    const dec = r.months[0];
    const nov = r.months[1];
    expect(dec).toMatchObject({ month: "2026-12", decided: 2, charged: 2, chargedValue: 550.1 });
    expect(nov).toMatchObject({ decided: 5, absorbed: 2, absorbedHours: 5.5, rework: 1, reworkCost: 210, variations: 2 });
    expect(r.totals.decided).toBe(7);
    expect(r.waitingOnClient).toBe(1);
    expect(r.pendingVariations).toBe(1);
    expect(r.undecided).toBe(3);
  });
});

describe("client approval", () => {
  it("needs who, a date not in the future and a known method", () => {
    expect(parseClientApproval({ name: "", date: "2026-12-01", method: "email" }, "2026-12-25").ok).toBe(false);
    expect(parseClientApproval({ name: "Sam", date: "2026-12-26", method: "email" }, "2026-12-25").ok).toBe(false);
    expect(parseClientApproval({ name: "Sam", date: "2026-12-01", method: "carrier pigeon" }, "2026-12-25").ok).toBe(false);
    expect(parseClientApproval({ name: " Sam ", date: "2026-12-01", method: "signed" }, "2026-12-25")).toEqual({
      ok: true,
      value: { client_approved_name: "Sam", client_approved_at: "2026-12-01", client_approval_method: "signed" },
    });
  });
  it("money documents get paths storage_object_is_money_document() hides", () => {
    expect(clientApprovalDocPath("j", "v", 1, "pdf")).toMatch(/^j\/variations\//);
    expect(extraWorkDocketPath("j", "e", 1, "jpg")).toMatch(/^j\/expense-receipt-/);
  });
  it("sniffs bytes, not names", () => {
    expect(sniffApprovalDoc(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("%PDF-1.7"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

type Role = "admin" | "office" | "technician";
let caller: { userId: string; role: Role } = { userId: "office-1", role: "office" };
let onJob = true;

const refuse = () => ({ ok: false, response: Response.json({ error: "Insufficient permissions" }, { status: 403 }) });
vi.mock("@/lib/api/guards", () => ({
  requireOfficeOrAdmin: async () => (caller.role === "technician" ? refuse() : { ok: true, userId: caller.userId, role: caller.role }),
  requireOnJob: async () =>
    caller.role !== "technician" || onJob
      ? { ok: true, userId: caller.userId, role: caller.role }
      : { ok: false, response: Response.json({ error: "This job isn't one of yours." }, { status: 403 }) },
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));

type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
let rpcCalls: { fn: string; args: Row; as: string }[] = [];
let rpcResult: { data: unknown; error: { code?: string; message: string } | null } = { data: null, error: null };
let uploads: { bucket: string; path: string; as: string }[] = [];
let removed: string[] = [];
let failInsert: string | null = null;
let missingTable = false;
let seq = 0;

function makeClient(as: "caller" | "service") {
  return {
    from(table: string) {
      const st: { action: string; payload?: Row; filters: ((r: Row) => boolean)[] } = { action: "select", filters: [] };
      const rows = () => (db[table] ?? (db[table] = []));
      const run = () => {
        if (missingTable && table.startsWith("extra_work")) return { data: null, error: { code: "42P01", message: "missing" } };
        const hit = rows().filter((r) => st.filters.every((f) => f(r)));
        if (st.action === "insert") {
          if (failInsert === table) return { data: null, error: { code: "23514", message: "nope" } };
          const list = Array.isArray(st.payload) ? (st.payload as Row[]) : [st.payload as Row];
          const made = list.map((p) => ({ id: p.id ?? `${table}-${++seq}`, created_at: `2026-12-2${seq}`, ...p }));
          rows().push(...made);
          return { data: made, error: null };
        }
        if (st.action === "update") {
          hit.forEach((r) => Object.assign(r, st.payload));
          return { data: hit, error: null };
        }
        if (st.action === "delete") {
          db[table] = rows().filter((r) => !hit.includes(r));
          return { data: hit, error: null };
        }
        return { data: hit, error: null };
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (p: Row) => ((st.action = "insert"), (st.payload = p), chain),
        update: (p: Row) => ((st.action = "update"), (st.payload = p), chain),
        delete: () => ((st.action = "delete"), chain),
        eq: (c: string, v: unknown) => (st.filters.push((r) => r[c] === v), chain),
        is: (c: string, v: unknown) => (st.filters.push((r) => (r[c] ?? null) === v), chain),
        in: (c: string, v: unknown[]) => (st.filters.push((r) => v.includes(r[c])), chain),
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const r = run();
          return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
        },
        single: async () => {
          const r = run();
          return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
        },
        then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
      };
      return chain;
    },
    rpc: async (fn: string, args: Row) => {
      rpcCalls.push({ fn, args, as });
      return rpcResult;
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => (uploads.push({ bucket, path, as }), { error: null }),
        remove: async (paths: string[]) => (removed.push(...paths), { error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
      }),
    },
  };
}
const adminMade = vi.fn();
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => makeClient("caller") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => (adminMade(), makeClient("service")) }));

import { POST as okPOST } from "@/app/api/extra-work/[id]/ok/route";
import { POST as decidePOST } from "@/app/api/extra-work/[id]/decide/route";
import { POST as docketPOST } from "@/app/api/jobs/[id]/extra-work/[entryId]/docket/route";
import { PATCH as approvalPATCH } from "@/app/api/variations/[id]/client-approval/route";

const JOB = "11111111-1111-4111-8111-111111111111";
const ENTRY = "22222222-2222-4222-8222-222222222222";
const VAR = "33333333-3333-4333-8333-333333333333";
const MAT = "44444444-4444-4444-8444-444444444444";
const json = (body: unknown) => new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

beforeEach(() => {
  caller = { userId: "office-1", role: "office" };
  onJob = true;
  db = {
    extra_work_entries: [{ id: ENTRY, job_id: JOB, raised_by: "tech-1", status: "sent", outcome: null }],
    jobs: [{ id: JOB, job_number: 2594, title: "Templestowe", customer_id: "cust", customer_po: "PO-9" }],
  };
  rpcCalls = [];
  rpcResult = { data: { variation_id: VAR, mistake_id: null }, error: null };
  uploads = [];
  removed = [];
  failInsert = null;
  missingTable = false;
  adminMade.mockClear();
});

describe("POST /api/extra-work/[id]/ok", () => {
  it("refuses technicians", async () => {
    caller = { userId: "tech-1", role: "technician" };
    expect((await okPOST(json({ answer: "ok" }), ctx(ENTRY))).status).toBe(403);
  });
  it("answers a waiting request as the caller", async () => {
    db.extra_work_entries[0].status = "waiting_ok";
    const res = await okPOST(json({ answer: "refused", note: "Not today" }), ctx(ENTRY));
    expect(res.status).toBe(200);
    expect(db.extra_work_entries[0]).toMatchObject({ status: "ok_refused", ok_reply_note: "Not today" });
    expect(adminMade).not.toHaveBeenCalled();
  });
  it("won't answer twice", async () => {
    expect((await okPOST(json({ answer: "ok" }), ctx(ENTRY))).status).toBe(409);
  });
});

describe("POST /api/extra-work/[id]/decide", () => {
  it("refuses technicians", async () => {
    caller = { userId: "tech-1", role: "technician" };
    expect((await decidePOST(json({ outcome: "absorb", note: "x" }), ctx(ENTRY))).status).toBe(403);
    expect(rpcCalls).toEqual([]);
  });
  it("runs decide_extra_work as the caller", async () => {
    rpcResult = { data: { variation_id: null, mistake_id: "m1" }, error: null };
    const res = await decidePOST(json({ outcome: "rework", note: "Leaking joint" }), ctx(ENTRY));
    expect(res.status).toBe(200);
    expect(rpcCalls).toEqual([
      { fn: "decide_extra_work", as: "caller", args: { p_entry: ENTRY, p_outcome: "rework", p_note: "Leaking joint", p_amount: null, p_estimate: null } },
    ]);
    expect((await res.json()).mistakeId).toBe("m1");
    expect(adminMade).not.toHaveBeenCalled();
  });
  it("maps 0144's errors to fixed sentences, and 409 before 0144", async () => {
    rpcResult = { data: null, error: { code: "MJ161", message: "raw" } };
    let res = await decidePOST(json({ outcome: "absorb", note: "x" }), ctx(ENTRY));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("This extra work has already been dealt with.");
    rpcResult = { data: null, error: { code: "PGRST202", message: "no function" } };
    res = await decidePOST(json({ outcome: "absorb", note: "x" }), ctx(ENTRY));
    expect(res.status).toBe(409);
  });
  it("charge: adds the variation to the job's existing draft invoice", async () => {
    db.job_variations = [{ id: VAR, job_id: JOB, custom_name: "Extra pit", quantity: 1, unit: "item", rate: 450, total_amount: 450, invoice_id: null, variation_type_id: null }];
    db.invoices = [
      { id: "inv-sent", job_id: JOB, status: "sent", created_at: "2026-12-20" },
      { id: "inv-draft", job_id: JOB, status: "draft", created_at: "2026-12-01" },
    ];
    db.invoice_items = [{ id: "i1", invoice_id: "inv-draft", quantity: 2, unit_price: 100 }];
    const res = await decidePOST(json({ outcome: "charge", note: "Extra pit", amount: 450 }), ctx(ENTRY));
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, invoiceId: "inv-draft", invoiceCreated: false, warning: null });
    expect(db.invoice_items.filter((i) => i.invoice_id === "inv-draft")).toHaveLength(2);
    expect(db.invoices.find((i) => i.id === "inv-draft")).toMatchObject({ subtotal: 650, tax_amount: 65, total: 715 });
    expect(db.job_variations[0].invoice_id).toBe("inv-draft");
    expect(adminMade).not.toHaveBeenCalled();
  });
  it("charge: makes a draft invoice when the job has none", async () => {
    db.job_variations = [{ id: VAR, job_id: JOB, custom_name: "Extra pit", quantity: 1, total_amount: 300, invoice_id: null }];
    db.invoices = [{ id: "inv-x", job_id: JOB, status: "draft", xero_invoice_id: "X1" }];
    const body = await (await decidePOST(json({ outcome: "charge", note: "Extra pit", amount: 300 }), ctx(ENTRY))).json();
    expect(body.invoiceCreated).toBe(true);
    const made = db.invoices.find((i) => i.id === body.invoiceId)!;
    expect(made).toMatchObject({ job_id: JOB, customer_id: "cust", status: "draft", customer_po: "PO-9", subtotal: 300, tax_amount: 30, total: 330, created_by: "office-1" });
    expect(db.invoice_items).toEqual([expect.objectContaining({ invoice_id: body.invoiceId, name: "Extra pit", quantity: 1, unit_price: 300 })]);
    expect(db.job_variations[0].invoice_id).toBe(body.invoiceId);
  });
  it("charge: a failed invoice step is a warning, not a refusal (the decision is saved)", async () => {
    db.job_variations = [{ id: VAR, job_id: JOB, custom_name: "Extra pit", quantity: 1, total_amount: 300, invoice_id: null }];
    db.invoices = [];
    failInsert = "invoice_items";
    const res = await decidePOST(json({ outcome: "charge", note: "Extra pit", amount: 300 }), ctx(ENTRY));
    expect(res.status).toBe(200);
    expect((await res.json()).warning).toMatch(/Variations to invoice/);
    expect(db.invoices).toEqual([]); // the empty draft was removed
  });
});

function docketReq(fields: { materialId?: string; photo?: Uint8Array | null }) {
  const form = new FormData();
  if (fields.materialId) form.append("materialId", fields.materialId);
  if (fields.photo) form.append("photo", new File([fields.photo as BlobPart], "docket.jpg", { type: "image/jpeg" }));
  return new NextRequest("http://x/api", { method: "POST", body: form });
}
const dctx = (entryId = ENTRY) => ({ params: Promise.resolve({ id: JOB, entryId }) });

describe("POST /api/jobs/[id]/extra-work/[entryId]/docket", () => {
  it("a technician on the job adds a docket to their own entry (money-shaped path, service role after the caller's read)", async () => {
    caller = { userId: "tech-1", role: "technician" };
    const res = await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx());
    expect(res.status).toBe(200);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].bucket).toBe("job-documents");
    expect(uploads[0].path).toMatch(new RegExp(`^${JOB}/expense-receipt-extra-work-${ENTRY}-\\d+\\.jpg$`));
    expect(db.extra_work_materials).toEqual([
      expect.objectContaining({ id: MAT, entry_id: ENTRY, name: "Docket", docket_photo_path: uploads[0].path, created_by: "tech-1" }),
    ]);
  });
  it("refuses someone else's entry, and a job they aren't on", async () => {
    caller = { userId: "tech-2", role: "technician" };
    expect((await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx())).status).toBe(403);
    onJob = false;
    expect((await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx())).status).toBe(403);
    expect(uploads).toEqual([]);
  });
  it("is idempotent on the material id", async () => {
    caller = { userId: "tech-1", role: "technician" };
    await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx());
    const again = await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx());
    expect(again.status).toBe(200);
    expect(uploads).toHaveLength(1);
    expect(db.extra_work_materials).toHaveLength(1);
  });
  it("refuses bytes that aren't a photo", async () => {
    caller = { userId: "tech-1", role: "technician" };
    const res = await docketPOST(docketReq({ materialId: MAT, photo: new TextEncoder().encode("%PDF-1.7 nope") }), dctx());
    expect(res.status).toBe(415);
    expect(uploads).toEqual([]);
  });
  it("removes the file if the row can't be saved; 409 once decided; 409 before 0144", async () => {
    caller = { userId: "tech-1", role: "technician" };
    failInsert = "extra_work_materials";
    expect((await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx())).status).toBe(500);
    expect(removed).toEqual([uploads[0].path]);
    failInsert = null;
    db.extra_work_entries[0].outcome = "absorb";
    expect((await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx())).status).toBe(409);
    missingTable = true;
    expect((await docketPOST(docketReq({ materialId: MAT, photo: JPEG }), dctx())).status).toBe(409);
  });
});

function approvalReq(fields: Record<string, string>, file?: Uint8Array) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append("file", new File([file as BlobPart], "approval.pdf", { type: "application/pdf" }));
  return new NextRequest("http://x/api", { method: "PATCH", body: form });
}

describe("PATCH /api/variations/[id]/client-approval", () => {
  beforeEach(() => {
    db.job_variations = [{ id: VAR, job_id: JOB, status: "pending_approval", client_approval_doc_path: null }];
  });
  it("refuses technicians", async () => {
    caller = { userId: "tech-1", role: "technician" };
    expect((await approvalPATCH(approvalReq({ name: "Sam", date: "2026-12-01", method: "email" }), ctx(VAR))).status).toBe(403);
  });
  it("records who, when and how, with the document under a money-shaped path, as the caller", async () => {
    const res = await approvalPATCH(approvalReq({ name: "Sam", date: "2026-12-01", method: "email" }, new TextEncoder().encode("%PDF-1.7")), ctx(VAR));
    expect(res.status).toBe(200);
    expect(uploads).toEqual([expect.objectContaining({ bucket: "job-documents", as: "caller" })]);
    expect(uploads[0].path).toMatch(new RegExp(`^${JOB}/variations/client-approval-${VAR}-\\d+\\.pdf$`));
    expect(db.job_variations[0]).toMatchObject({ client_approved_name: "Sam", client_approved_at: "2026-12-01", client_approval_method: "email", client_approval_doc_path: uploads[0].path });
    expect(adminMade).not.toHaveBeenCalled();
  });
  it("refuses a bad method", async () => {
    expect((await approvalPATCH(approvalReq({ name: "Sam", date: "2026-12-01", method: "fax" }), ctx(VAR))).status).toBe(400);
  });
});
