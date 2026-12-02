import { describe, expect, it } from "vitest";
import { approveJob } from "@/lib/approve-job";
import { loadJobHours, pricedPosByJob } from "@/lib/invoice-hours";

// Approve on a job that has a builder PO already in the system allocates its
// work to that PO instead of queuing every attendance to an invoice
// (Justin, 2 Dec 2026).

type Row = Record<string, any>;

/** A small chainable fake: eq/in/is/not filter, order/maybeSingle/single, insert/update/delete recorded. */
function fakeDb(tables: Record<string, Row[]>) {
  const writes: Array<{ table: string; op: string; values?: any }> = [];
  const query = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let op: "select" | "update" | "insert" | "delete" = "select";
    let values: any = null;
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] === v)), q),
      neq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] !== v)), q),
      in: (c: string, vs: any[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), q),
      is: (c: string, v: any) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
      not: (c: string, _op: string, v: any) => ((rows = rows.filter((r) => (r[c] ?? null) !== v)), q),
      order: () => q,
      update: (v: any) => ((op = "update"), (values = v), q),
      insert: (v: any) => ((op = "insert"), (values = v), q),
      delete: () => ((op = "delete"), q),
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      single: () => {
        writes.push({ table, op, values });
        return Promise.resolve({ data: { id: `${table}-new` }, error: null });
      },
      then: (res: any, rej: any) => {
        if (op !== "select") writes.push({ table, op, values });
        return Promise.resolve({ data: op === "select" ? rows : null, error: null, count: rows.length }).then(res, rej);
      },
    };
    return q;
  };
  return { db: { from: query } as any, writes };
}

const job = { id: "j1", job_number: 2542, title: "Lot 8", customer_id: "c1", customer_po: null, status: "completed", admin_status: "pending" };
const entry = (over: Row = {}) => ({
  id: "e1", job_id: "j1", staff_id: "s1", entry_type: "work", clock_in: "2026-12-01T21:00:00Z", clock_out: "2026-12-02T05:00:00Z",
  cost_center_id: null, invoice_id: null, variation_id: null, profiles: { full_name: "Dave" }, po_cost_centers: null, ...over,
});

describe("pricedPosByJob", () => {
  it("lists only POs with a value", async () => {
    const { db } = fakeDb({
      purchase_orders: [
        { job_id: "j1", po_number: "2542-1", total_value: 12000 },
        { job_id: "j1", po_number: "2542-2", total_value: 0 },
      ],
    });
    expect((await pricedPosByJob(db, ["j1"])).get("j1")).toEqual(["2542-1"]);
  });
});

describe("hours with no cost centre on a job with a priced PO", () => {
  it("count against that PO", async () => {
    const { db } = fakeDb({
      time_entries: [entry()],
      job_items: [],
      purchase_orders: [{ job_id: "j1", po_number: "2542-1", total_value: 12000 }],
    });
    expect((await loadJobHours(db, ["j1"])).get("j1")?.[0].on_po).toBe("2542-1");
  });
  it("stay billable when the job has no priced PO", async () => {
    const { db } = fakeDb({ time_entries: [entry()], job_items: [], purchase_orders: [] });
    expect((await loadJobHours(db, ["j1"])).get("j1")?.[0].on_po).toBeNull();
  });
});

describe("approveJob", () => {
  it("a job with a priced PO and nothing extra: no invoice, not queued, allocated to the PO", async () => {
    const { db, writes } = fakeDb({
      jobs: [job],
      invoices: [],
      time_entries: [entry()],
      job_items: [],
      job_variations: [],
      purchase_orders: [{ job_id: "j1", po_number: "2542-1", total_value: 12000 }],
    });
    const r = await approveJob(db, { jobId: "j1", approverId: "a1" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.invoiceId).toBeNull();
    expect(r.allocatedToPo).toEqual(["2542-1"]);
    expect(r.unpricedHours).toBe(0);
    expect(writes.some((w) => w.table === "invoices" && w.op === "insert")).toBe(false);
    const approve = writes.find((w) => w.table === "jobs" && w.op === "update");
    expect(approve?.values).toMatchObject({ admin_status: "approved", ready_to_invoice: false });
  });

  it("extras on a PO job still make a draft invoice", async () => {
    const { db, writes } = fakeDb({
      jobs: [job],
      invoices: [],
      time_entries: [],
      job_items: [{ job_id: "j1", name: "Extra pit", description: null, quantity: 1, unit_price: 300, pricing_item_id: null }],
      job_variations: [],
      purchase_orders: [{ job_id: "j1", po_number: "2542-1", total_value: 12000 }],
    });
    const r = await approveJob(db, { jobId: "j1", approverId: "a1" });
    expect(r.ok && r.invoiceCreated).toBe(true);
    if (r.ok) expect(r.allocatedToPo).toEqual([]);
    expect(writes.some((w) => w.table === "invoices" && w.op === "insert")).toBe(true);
  });

  it("no PO and nothing to bill: queued for an invoice as before", async () => {
    const { db, writes } = fakeDb({ jobs: [job], invoices: [], time_entries: [], job_items: [], job_variations: [], purchase_orders: [] });
    const r = await approveJob(db, { jobId: "j1", approverId: "a1" });
    expect(r.ok && r.allocatedToPo.length === 0).toBe(true);
    expect(writes.find((w) => w.table === "jobs" && w.op === "update")?.values).toMatchObject({ ready_to_invoice: true });
  });
});
