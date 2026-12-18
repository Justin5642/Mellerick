import { FinanceRepository, computeTotals } from "./finance";
import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { Operation, WriteOperation } from "../outbox/types";
import type { TimeSource } from "../time";

function seqIds(): IdGen {
  let n = 0;
  return { newId: () => `id-${++n}` };
}
const fixedTime = (ms = 1_000): TimeSource => ({ nowMs: () => ms, nowIso: () => "2026-07-22T00:00:00.000Z" });

function captureOutbox(): { outbox: Outbox; ops: WriteOperation[] } {
  const ops: WriteOperation[] = [];
  const outbox = { enqueue: jest.fn(async (op: Operation) => void ops.push(op as WriteOperation)) } as unknown as Outbox;
  return { outbox, ops };
}
const byTable = (ops: WriteOperation[], table: string) => ops.filter((o) => o.table === table);

// The web and the phone must produce the SAME invoice, and until this case
// existed they did not. The only totals test used 120 / 12 / 132 — values that
// round exactly — so raw float arithmetic and correctly rounded arithmetic gave
// identical answers and the difference was invisible.
//
// A tax invoice whose subtotal plus GST does not equal its total is the defect
// the web fixed with moneyTotals; the phone kept writing it, at four call
// sites, under a comment claiming the maths was "identical to the web".
describe("computeTotals rounds like the database does", () => {
  it("produces a subtotal, GST and total that add up on values that do not round exactly", () => {
    const { subtotal, gst, total } = computeTotals([
      { name: "a", quantity: 3, unitPrice: 33.33 },
      { name: "b", quantity: 1, unitPrice: 0.005 },
    ]);

    // Each is stored in a decimal(10,2) column and rounds independently, so the
    // three have to agree AFTER rounding — not before.
    expect(subtotal).toBe(Number(subtotal.toFixed(2)));
    expect(gst).toBe(Number(gst.toFixed(2)));
    expect(total).toBe(Number(total.toFixed(2)));
    expect(Number((subtotal + gst).toFixed(2))).toBe(total);
  });

  it("rounds each line before summing, so the customer can add the lines themselves", () => {
    // 0.005 * 3 = 0.015. Rounded per line first it is 0.02 * 3; summed raw it
    // is 0.015 -> 0.02. The per-line figures are what appears on the invoice.
    const { subtotal } = computeTotals([
      { name: "b", quantity: 1, unitPrice: 0.005 },
      { name: "b", quantity: 1, unitPrice: 0.005 },
      { name: "b", quantity: 1, unitPrice: 0.005 },
    ]);
    expect(subtotal).toBe(0.03);
  });
});

describe("computeTotals", () => {
  it("computes subtotal, 10% GST and total", () => {
    expect(computeTotals([{ name: "a", quantity: 2, unitPrice: 50 }, { name: "b", quantity: 1, unitPrice: 20 }])).toEqual({
      subtotal: 120,
      gst: 12,
      total: 132,
    });
  });
  it("is zero for no items", () => {
    expect(computeTotals([])).toEqual({ subtotal: 0, gst: 0, total: 0 });
  });
});

describe("FinanceRepository.createInvoice", () => {
  it("inserts a draft invoice with computed totals and item rows that depend on it, without per-line totals", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    const id = await repo.createInvoice({
      customerId: "cust-1",
      jobId: "job-1",
      title: "Backflow retest",
      items: [
        { name: "Labour", quantity: 2, unitPrice: 90 },
        { name: "Parts", quantity: 1, unitPrice: 30 },
      ],
    });

    const [inv] = byTable(ops, "invoices");
    expect(id).toBe("id-1");
    expect(inv.op).toBe("insert");
    expect(inv.rowId).toBe("id-1");
    expect(inv.payload).toMatchObject({ customer_id: "cust-1", job_id: "job-1", title: "Backflow retest", status: "draft", subtotal: 210, tax_amount: 21, total: 231 });

    const items = byTable(ops, "invoice_items");
    expect(items).toHaveLength(2);
    for (const it of items) {
      expect(it.op).toBe("insert");
      expect(it.dependsOn).toBe(inv.id); // items never insert before the invoice row
      expect(it.payload.invoice_id).toBe("id-1");
      expect(it.payload).not.toHaveProperty("total"); // DB GENERATED column
    }
    expect(items[0].payload).toMatchObject({ name: "Labour", quantity: 2, unit_price: 90 });
  });

  it("create-from-job: reconcile marks variations billed and clears ready_to_invoice, all gated on the invoice", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    const id = await repo.createInvoice({
      customerId: "cust-1",
      jobId: "job-1",
      title: "#42 — Fix",
      items: [{ name: "Labour", quantity: 1, unitPrice: 100 }],
      reconcile: { markVariationIds: ["var-1", "var-2"] },
    });
    const [inv] = byTable(ops, "invoices");

    const varUpdates = byTable(ops, "job_variations");
    expect(varUpdates).toHaveLength(2);
    for (const v of varUpdates) {
      expect(v.op).toBe("update");
      expect(v.dependsOn).toBe(inv.id); // never mark billed before the invoice exists
      expect(v.payload).toEqual({ invoice_id: id });
    }
    expect(varUpdates.map((v) => v.rowId).sort()).toEqual(["var-1", "var-2"]);

    const [jobUpdate] = byTable(ops, "jobs");
    expect(jobUpdate.op).toBe("update");
    expect(jobUpdate.rowId).toBe("job-1");
    expect(jobUpdate.dependsOn).toBe(inv.id);
    expect(jobUpdate.payload).toEqual({ ready_to_invoice: false });
  });

  it("does NOT reconcile when no reconcile is supplied (plain create leaves the job/variations alone)", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.createInvoice({ customerId: "c1", jobId: "job-1", title: "X", items: [{ name: "L", quantity: 1, unitPrice: 10 }] });
    expect(byTable(ops, "job_variations")).toHaveLength(0);
    expect(byTable(ops, "jobs")).toHaveLength(0);
  });
});

describe("FinanceRepository.editInvoice", () => {
  it("updates the invoice then deletes old items and inserts new ones, all gated on the update", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.editInvoice({
      invoiceId: "inv-9",
      title: "Updated",
      existingItemIds: ["old-1", "old-2"],
      items: [{ name: "New line", quantity: 3, unitPrice: 10 }],
    });

    const [upd] = byTable(ops, "invoices");
    expect(upd.op).toBe("update");
    expect(upd.rowId).toBe("inv-9");
    expect(upd.payload).toMatchObject({ title: "Updated", subtotal: 30, tax_amount: 3, total: 33 });

    const itemOps = byTable(ops, "invoice_items");
    const deletes = itemOps.filter((o) => o.op === "delete");
    const inserts = itemOps.filter((o) => o.op === "insert");
    expect(deletes.map((d) => d.rowId).sort()).toEqual(["old-1", "old-2"]);
    expect(inserts).toHaveLength(1);
    for (const o of itemOps) expect(o.dependsOn).toBe(upd.id); // never run before the invoice update
  });

  it("keeps source='hours' on re-inserted hours lines (else a web re-apply bills them twice)", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.editInvoice({
      invoiceId: "inv-9",
      title: "T",
      existingItemIds: ["old-1", "old-2"],
      items: [
        { name: "Labour", quantity: 4, unitPrice: 120, source: "hours" },
        { name: "Parts", quantity: 1, unitPrice: 50, source: null },
      ],
    });
    const inserts = byTable(ops, "invoice_items").filter((o) => o.op === "insert");
    expect(inserts[0].payload).toMatchObject({ name: "Labour", source: "hours" });
    expect(inserts[1].payload).not.toHaveProperty("source");

    await repo.createQuote({ customerId: "c1", title: "Q", items: [{ name: "x", quantity: 1, unitPrice: 1, source: "hours" }] });
    // quote_items has no source column — never sent there.
    expect(byTable(ops, "quote_items")[0].payload).not.toHaveProperty("source");
  });

  it("leaves the builder PO and progress-claim columns alone unless the form sends them", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.editInvoice({ invoiceId: "inv-9", title: "T", existingItemIds: [], items: [{ name: "a", quantity: 1, unitPrice: 1 }] });
    const payload = byTable(ops, "invoices")[0].payload;
    for (const col of ["customer_po", "is_progress_claim", "claim_number", "claim_contract_value", "claim_previous"]) {
      expect(payload).not.toHaveProperty(col);
    }
  });

  it("writes the customer PO and the claim columns when given (null clears the PO)", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    const claim = { is_progress_claim: true, claim_number: 3, claim_contract_value: 9200, claim_previous: 4000 };
    await repo.editInvoice({ invoiceId: "inv-9", title: "T", existingItemIds: [], items: [], customerPo: null, claim });
    expect(byTable(ops, "invoices")[0].payload).toMatchObject({ customer_po: null, ...claim });

    await repo.createInvoice({ customerId: "c1", title: "N", items: [], customerPo: "S-1", claim });
    const created = byTable(ops, "invoices")[1];
    expect(created.op).toBe("insert");
    expect(created.payload).toMatchObject({ customer_po: "S-1", ...claim, status: "draft" });
  });
});

describe("FinanceRepository quotes + pricing", () => {
  it("createQuote inserts a draft quote + items (quote_id set, no total)", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.createQuote({ customerId: "c1", title: "Q", validUntilIso: "2026-08-01", items: [{ name: "x", quantity: 1, unitPrice: 100 }] });
    expect(byTable(ops, "quotes")[0].payload).toMatchObject({ status: "draft", valid_until: "2026-08-01", subtotal: 100, tax_amount: 10, total: 110 });
    const item = byTable(ops, "quote_items")[0];
    expect(item.payload.quote_id).toBe("id-1");
    expect(item.payload).not.toHaveProperty("total");
  });

  it("setQuoteStatus updates only the status", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    await repo.setQuoteStatus("q1", "accepted");
    expect(ops[0]).toMatchObject({ table: "quotes", op: "update", rowId: "q1", payload: { status: "accepted" } });
  });

  it("pricing create/update/deactivate enqueue the right ops", async () => {
    const { outbox, ops } = captureOutbox();
    const repo = new FinanceRepository(outbox, seqIds(), fixedTime());
    const id = await repo.createPricingItem({ name: "Callout", category: "labour", pricingType: "flat_rate", unitPrice: 120 });
    expect(id).toBe("id-1");
    expect(ops[0]).toMatchObject({ table: "pricing_items", op: "insert", payload: { name: "Callout", pricing_type: "flat_rate", unit_price: 120, unit: "each", is_active: true } });

    const box2 = captureOutbox();
    await new FinanceRepository(box2.outbox, seqIds(), fixedTime()).deactivatePricingItem("p1");
    expect(box2.ops[0]).toMatchObject({ table: "pricing_items", op: "update", rowId: "p1", payload: { is_active: false } });

    const box3 = captureOutbox();
    await new FinanceRepository(box3.outbox, seqIds(), fixedTime()).reactivatePricingItem("p1");
    expect(box3.ops[0]).toMatchObject({ table: "pricing_items", op: "update", rowId: "p1", payload: { is_active: true } });
  });
});
