import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  creditMatches,
  creditNoteSqlSentence,
  creditPeriodTotals,
  creditRoom,
  creditSummary,
  creditTotals,
  formatCreditNumber,
  invoiceNet,
  isMissingCreditNotes,
  lineAmount,
  parseCreditListFilter,
  sumCredits,
  validateCreditNote,
} from "@/lib/credit-notes";
import { poInvoiceState } from "@/lib/po-invoice";
import { creditedByInvoice, withCredited } from "@/lib/credit-notes-read";
import { describeInvoiceEvent } from "@/lib/invoice-events";

// Credit notes to builders (Justin, 7 Dec 2026; migration 0139, a draft until
// applied). The database works the amounts out again and decides; these pin
// the rules the dialog shows and the routes' auth, caller-only writes and
// fixed sentences.

const credit = (over: Partial<{ status: string; subtotal: number; total: number; issued_on: string; invoice_id: string }> = {}) => ({
  id: "c1",
  invoice_id: "inv-1",
  status: "issued",
  subtotal: 100,
  total: 110,
  issued_on: "2026-12-07",
  ...over,
});

describe("credit amounts", () => {
  it("rounds a line as Postgres does", () => {
    expect(lineAmount(2, 100)).toBe(200);
    expect(lineAmount(1.5, 33.33)).toBe(50); // 49.995 → 50.00
    expect(lineAmount(3, 0.1)).toBe(0.3);
    expect(lineAmount(0.333, 10)).toBe(3.33);
  });

  it("adds GST as on the invoice", () => {
    const lines = [{ quantity: 2, unit_price: 100 }, { quantity: 1, unit_price: 50.5 }];
    expect(creditTotals(lines, { tax_amount: 100, tax_rate: 10 })).toEqual({ subtotal: 250.5, tax: 25.05, total: 275.55 });
    expect(creditTotals(lines, { tax_amount: 0, tax_rate: 10 })).toEqual({ subtotal: 250.5, tax: 0, total: 250.5 });
    expect(creditTotals(lines, { tax_amount: 100 })).toEqual({ subtotal: 250.5, tax: 25.05, total: 275.55 });
  });

  it("leaves void credits out", () => {
    const cs = [credit(), credit({ status: "void", subtotal: 50, total: 55 })];
    expect(sumCredits(cs)).toEqual({ subtotal: 100, total: 110, count: 1 });
    expect(creditRoom(1000, cs)).toBe(900);
    expect(creditRoom(100, cs)).toBe(0);
  });

  it("shows what the invoice comes to and what's still owed", () => {
    expect(invoiceNet({ total: 1100, amount_paid: 700 }, [credit({ total: 275.55, subtotal: 250.5 })])).toEqual({
      invoiced: 1100,
      credited: 275.55,
      net: 824.45,
      paid: 700,
      owing: 124.45,
      overpaid: 0,
    });
    const paidInFull = invoiceNet({ total: 1100, amount_paid: 1100 }, [credit()]);
    expect(paidInFull.owing).toBe(0);
    expect(paidInFull.overpaid).toBe(110);
  });
});

describe("validateCreditNote", () => {
  const ok = { reason: "po_item_removed", description: " Pit removed ", lines: [{ name: "Pit", quantity: "1", unit_price: "250" }] };
  it("accepts and tidies a good one", () => {
    const v = validateCreditNote(ok);
    expect(v.ok && v.description).toBe("Pit removed");
    expect(v.ok && v.lines[0]).toEqual({ name: "Pit", description: null, quantity: 1, unit_price: 250, po_cost_center_id: null });
  });
  it("refuses in plain words", () => {
    expect(validateCreditNote({ ...ok, reason: "nope" })).toEqual({ ok: false, error: "Pick why the builder is getting a credit." });
    expect(validateCreditNote({ ...ok, description: "  " }).ok).toBe(false);
    expect(validateCreditNote({ ...ok, lines: [] })).toEqual({ ok: false, error: "Add at least one line to credit." });
    expect(validateCreditNote({ ...ok, lines: [{ name: "Pit", quantity: "0", unit_price: "5" }] })).toEqual({
      ok: false,
      error: 'Give "Pit" a quantity above 0.',
    });
    expect(validateCreditNote({ ...ok, lines: [{ name: "Pit", quantity: "1", unit_price: "0" }] })).toEqual({
      ok: false,
      error: "The credit must be more than $0.",
    });
  });
});

describe("the database's refusals", () => {
  it("maps every 0139 code to a sentence", () => {
    for (const code of ["MJ150", "MJ151", "MJ152", "MJ153", "MJ154", "MJ155", "MJ156", "MJ157", "MJ158"]) {
      expect(creditNoteSqlSentence(code)).toMatch(/\.$/);
    }
    expect(creditNoteSqlSentence("23505")).toBeNull();
    expect(isMissingCreditNotes({ code: "PGRST205" })).toBe(true);
    expect(isMissingCreditNotes({ code: "42883" })).toBe(true);
    expect(isMissingCreditNotes({ code: "23514" })).toBe(false);
  });
});

describe("credits come off what a PO has been invoiced", () => {
  const po = { id: "po1", po_number: "2542-1", total_value: 1000 };
  const inv = { id: "inv-1", invoice_number: 12, subtotal: 1000, status: "sent", customer_po: "2542-1" };
  it("nets credits", () => {
    const s = poInvoiceState(po, [{ ...inv, credited: 250 }]);
    expect(s).toMatchObject({ status: "part", invoiced: 750, credited: 250, remaining: 250 });
    expect(poInvoiceState(po, [inv]).status).toBe("full");
  });
  it("a lowered PO with its credit reads fully invoiced", () => {
    expect(poInvoiceState({ ...po, total_value: 750 }, [{ ...inv, credited: 250 }]).status).toBe("full");
  });
  it("attaches live credits per invoice", () => {
    const rows = [
      credit({ invoice_id: "inv-1", subtotal: 100 }),
      credit({ invoice_id: "inv-1", subtotal: 50.25 }),
      credit({ invoice_id: "inv-1", subtotal: 999, status: "void" }),
    ] as never[];
    expect(creditedByInvoice(rows).get("inv-1")).toBe(150.25);
    expect(withCredited([{ id: "inv-1" }, { id: "inv-2" }], rows)).toEqual([
      { id: "inv-1", credited: 150.25 },
      { id: "inv-2", credited: 0 },
    ]);
    expect(withCredited([{ id: "inv-1" }], null)).toEqual([{ id: "inv-1", credited: 0 }]);
  });
});

describe("the list page", () => {
  it("totals this month, this financial year and all time", () => {
    const cs = [
      credit({ issued_on: "2026-12-02", total: 110, subtotal: 100 }),
      credit({ issued_on: "2026-08-01", total: 55, subtotal: 50 }),
      credit({ issued_on: "2026-05-01", total: 22, subtotal: 20 }),
      credit({ issued_on: "2026-12-03", total: 999, subtotal: 900, status: "void" }),
    ];
    const t = creditPeriodTotals(cs, "2026-12-07");
    expect(t.thisMonth).toEqual({ subtotal: 100, total: 110, count: 1 });
    expect(t.thisFy).toEqual({ subtotal: 150, total: 165, count: 2 });
    expect(t.all).toEqual({ subtotal: 170, total: 187, count: 3 });
  });
  it("filters and searches", () => {
    expect(parseCreditListFilter({ status: "void", reason: "scope_reduced", q: " CN-1001 " })).toEqual({
      status: "void",
      reason: "scope_reduced",
      q: "CN-1001",
    });
    expect(parseCreditListFilter({ status: "x", reason: "y" })).toEqual({ status: "all", reason: null, q: "" });
    const c = { credit_number: 1001, po_number: "2542-1", description: "Stormwater pit removed" };
    expect(creditMatches(c, { invoiceNumber: 27650, builder: "Luxton Homes" }, "cn-1001")).toBe(true);
    expect(creditMatches(c, { invoiceNumber: 27650, builder: "Luxton Homes" }, "luxton pit")).toBe(true);
    expect(creditMatches(c, { invoiceNumber: 27650, builder: "Luxton Homes" }, "#27650")).toBe(true);
    expect(creditMatches(c, { invoiceNumber: 27650, builder: "Luxton Homes" }, "metricon")).toBe(false);
  });
  it("labels", () => {
    expect(formatCreditNumber(1001)).toBe("CN-1001");
    expect(creditSummary({ credit_number: 1001, reason: "po_item_removed", total: 275.55, status: "void" })).toBe(
      "CN-1001 · Builder took it off their PO · −$275.55 (void)"
    );
  });
});

describe("the invoice log", () => {
  const ev = (kind: string, detail: Record<string, unknown>) => ({ id: "e", invoice_id: "inv-1", kind, detail, created_at: "2026-12-07T01:00:00Z" });
  it("describes credit-note rows", () => {
    expect(
      describeInvoiceEvent(ev("credit_note_issued", { credit_number: 1001, total: 275.55, reason: "po_item_removed", po_number: "2542-1", po_value_before: 5000, po_value_after: 4749.5 }))
    ).toMatchObject({ title: "Credit note CN-1001 issued — −$275.55", lines: ["Builder took it off their PO", "PO 2542-1 value lowered $5000.00 → $4749.50"] });
    expect(describeInvoiceEvent(ev("credit_note_voided", { credit_number: 1001, void_reason: "Wrong invoice" }))).toMatchObject({
      title: "Credit note CN-1001 voided",
      lines: ["Why: Wrong invoice"],
    });
    expect(describeInvoiceEvent(ev("credit_note_emailed", { credit_number: 1001, to: ["a@b.com"] })).title).toBe(
      "Credit note CN-1001 emailed to a@b.com"
    );
    expect(describeInvoiceEvent(ev("credit_note_xero", { credit_number: 1001, xero_number: "CN-0042" })).lines).toEqual(["Xero number CN-0042"]);
  });
});

// ---------------------------------------------------------------- routes
const requireOfficeOrAdmin = vi.fn();
const requireAdmin = vi.fn();
vi.mock("@/lib/api/guards", () => ({
  requireOfficeOrAdmin: (...a: unknown[]) => requireOfficeOrAdmin(...a),
  requireAdmin: (...a: unknown[]) => requireAdmin(...a),
}));
const adminClient = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminClient() }));

let rpcAnswer: { data: unknown; error: unknown };
let updateAnswer: { data: unknown; error: unknown };
const calls: { op: string; args: unknown[] }[] = [];
function client() {
  return {
    rpc: async (...args: unknown[]) => (calls.push({ op: "rpc", args }), rpcAnswer),
    from(table: string) {
      const q: any = {
        update: (p: unknown) => (calls.push({ op: `update:${table}`, args: [p] }), q),
        eq: (...a: unknown[]) => (calls.push({ op: "eq", args: a }), q),
        select: () => Promise.resolve(updateAnswer),
      };
      return q;
    },
  };
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => client() }));

import { POST as issue } from "@/app/api/invoices/[id]/credit-notes/route";
import { PATCH as patchCredit } from "@/app/api/credit-notes/[id]/route";

const INV = "11111111-1111-4111-8111-111111111111";
const CN = "22222222-2222-4222-8222-222222222222";
const PO = "33333333-3333-4333-8333-333333333333";
const req = (method: string, body: unknown) =>
  new NextRequest("https://app.test/api/x", { method, headers: { authorization: "Bearer tok" }, body: JSON.stringify(body) });
const forbidden = { ok: false, response: NextResponse.json({ error: "Insufficient permissions" }, { status: 403 }) };
const good = {
  id: CN,
  reason: "po_item_removed",
  description: "Pit removed from PO 2542-1",
  purchaseOrderId: PO,
  lowerPo: true,
  lines: [{ name: "Pit", quantity: 1, unit_price: 250 }],
};

beforeEach(() => {
  calls.length = 0;
  requireOfficeOrAdmin.mockReset().mockResolvedValue({ ok: true, userId: "u1", role: "office" });
  requireAdmin.mockReset();
  adminClient.mockReset();
  rpcAnswer = { data: CN, error: null };
  updateAnswer = { data: [{ id: CN, status: "void", xero_credit_note_id: null }], error: null };
});

describe("POST /api/invoices/[id]/credit-notes", () => {
  it("refuses anyone but office/admin before reading anything", async () => {
    requireOfficeOrAdmin.mockResolvedValue(forbidden);
    const res = await issue(req("POST", good), { params: Promise.resolve({ id: INV }) });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("issues through the database function as the caller — never the service role", async () => {
    const res = await issue(req("POST", good), { params: Promise.resolve({ id: INV }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, id: CN });
    const rpc = calls.find((c) => c.op === "rpc")!;
    expect(rpc.args[0]).toBe("issue_invoice_credit_note");
    expect(rpc.args[1]).toMatchObject({
      p_note: { id: CN, invoice_id: INV, purchase_order_id: PO, reason: "po_item_removed", description: "Pit removed from PO 2542-1" },
      p_lower_po: true,
    });
    expect(adminClient).not.toHaveBeenCalled();
  });

  it("doesn't lower a PO when none is picked", async () => {
    await issue(req("POST", { ...good, purchaseOrderId: null }), { params: Promise.resolve({ id: INV }) });
    expect((calls.find((c) => c.op === "rpc")!.args[1] as { p_lower_po: boolean }).p_lower_po).toBe(false);
  });

  it("checks the body before calling the database", async () => {
    const bad = await issue(req("POST", { ...good, lines: [] }), { params: Promise.resolve({ id: INV }) });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("Add at least one line to credit.");
    const noId = await issue(req("POST", { ...good, id: "x" }), { params: Promise.resolve({ id: INV }) });
    expect(noId.status).toBe(400);
    expect(calls.find((c) => c.op === "rpc")).toBeUndefined();
  });

  it("answers the database's refusals in plain words", async () => {
    rpcAnswer = { data: null, error: { code: "MJ150", message: "Credits on this invoice would come to more than the invoice (1250.00 of 1000.00 ex GST)." } };
    const over = await issue(req("POST", good), { params: Promise.resolve({ id: INV }) });
    expect(over.status).toBe(409);
    expect((await over.json()).error).toBe("That's more than is left to credit on this invoice.");

    rpcAnswer = { data: null, error: { code: "PGRST202", message: "x" } };
    const missing = await issue(req("POST", good), { params: Promise.resolve({ id: INV }) });
    expect(missing.status).toBe(409);
    expect((await missing.json()).error).toMatch(/aren't switched on yet/);

    rpcAnswer = { data: null, error: { code: "XX000", message: "secret internals" } };
    const other = await issue(req("POST", good), { params: Promise.resolve({ id: INV }) });
    expect(other.status).toBe(500);
    expect(JSON.stringify(await other.json())).not.toContain("internals");
  });
});

describe("PATCH /api/credit-notes/[id] (void)", () => {
  it("refuses anyone but office/admin", async () => {
    requireOfficeOrAdmin.mockResolvedValue(forbidden);
    const res = await patchCredit(req("PATCH", { action: "void", reason: "Wrong" }), { params: Promise.resolve({ id: CN }) });
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("needs a reason", async () => {
    const res = await patchCredit(req("PATCH", { action: "void", reason: "  " }), { params: Promise.resolve({ id: CN }) });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("voids as the caller and says when it's in Xero", async () => {
    updateAnswer = { data: [{ id: CN, status: "void", xero_credit_note_id: "X-1" }], error: null };
    const res = await patchCredit(req("PATCH", { action: "void", reason: "Wrong invoice" }), { params: Promise.resolve({ id: CN }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, inXero: true });
    expect(calls[0]).toEqual({ op: "update:invoice_credit_notes", args: [{ status: "void", void_reason: "Wrong invoice" }] });
    expect(adminClient).not.toHaveBeenCalled();
  });

  it("answers a locked change or a missing note", async () => {
    updateAnswer = { data: null, error: { code: "MJ157", message: "x" } };
    const locked = await patchCredit(req("PATCH", { action: "void", reason: "x" }), { params: Promise.resolve({ id: CN }) });
    expect(locked.status).toBe(409);
    updateAnswer = { data: [], error: null };
    const gone = await patchCredit(req("PATCH", { action: "void", reason: "x" }), { params: Promise.resolve({ id: CN }) });
    expect(gone.status).toBe(404);
  });
});
