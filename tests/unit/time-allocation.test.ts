import { describe, expect, it } from "vitest";
import { loadJobHours, poLineLabel, poLinesByJob, singlePo } from "@/lib/invoice-hours";
import { needsAllocation, unallocatedHours, timeLineLabels } from "@/lib/time-allocation";

// Allocating logged time to the right PO / cost centre (Justin, 2 Dec 2026).

type Row = Record<string, any>;
function fakeDb(tables: Record<string, Row[]>) {
  const query = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] === v)), q),
      in: (c: string, vs: any[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), q),
      is: (c: string, v: any) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
      not: (c: string, _op: string, v: any) => ((rows = rows.filter((r) => (r[c] ?? null) !== v)), q),
      order: () => q,
      then: (res: any, rej: any) => Promise.resolve({ data: rows, error: null }).then(res, rej),
    };
    return q;
  };
  return { from: query } as any;
}

const entry = (over: Row = {}) => ({
  id: "e1", job_id: "j1", staff_id: "s1", entry_type: "work", clock_in: "2026-12-01T21:00:00Z", clock_out: "2026-12-02T05:00:00Z",
  cost_center_id: null, invoice_id: null, variation_id: null, profiles: { full_name: "Dave" }, po_cost_centers: null, ...over,
});

describe("hours with no cost centre", () => {
  it("go against the PO when the job has exactly one priced PO", () => {
    expect(singlePo(["2542-1"])).toBe("2542-1");
    expect(singlePo(undefined)).toBeNull();
    expect(singlePo([])).toBeNull();
  });
  it("stay unallocated (billable) when the job has several priced POs", async () => {
    const db = fakeDb({
      time_entries: [entry()],
      job_items: [],
      purchase_orders: [
        { job_id: "j1", po_number: "2542-1", total_value: 12000 },
        { job_id: "j1", po_number: "2542-2", total_value: 8000 },
      ],
    });
    expect((await loadJobHours(db, ["j1"])).get("j1")?.[0].on_po).toBeNull();
  });
});

describe("poLinesByJob", () => {
  it("lists each job's PO lines labelled with their PO number, no amounts", async () => {
    const db = fakeDb({
      purchase_orders: [
        { job_id: "j1", po_number: "2542-1", po_cost_centers: [{ id: "l2", name: "Stormwater" }, { id: "l1", name: "Sewer" }] },
        { job_id: "j1", po_number: "2542-2", po_cost_centers: [{ id: "l3", name: "Transport" }] },
      ],
    });
    const lines = (await poLinesByJob(db, ["j1"])).get("j1");
    expect(lines).toEqual([
      { id: "l1", label: "PO 2542-1 · Sewer" },
      { id: "l2", label: "PO 2542-1 · Stormwater" },
      { id: "l3", label: "PO 2542-2 · Transport" },
    ]);
  });
  it("labels a line with no PO number by its name alone", () => {
    expect(poLineLabel(null, "Sewer")).toBe("Sewer");
    expect(poLineLabel("  ", "")).toBe("Cost centre");
  });
});

describe("rules", () => {
  it("sums the hours on no cost centre", () => {
    expect(unallocatedHours([{ costCentreKey: "none", hours: 2 }, { costCentreKey: "l1", hours: 5 }, { costCentreKey: "none", hours: 1.5 }])).toBe(3.5);
  });
  it("flags untagged work only when the job's lines span more than one PO", () => {
    const two = [{ po_number: "1" }, { po_number: "2" }];
    expect(needsAllocation({ cost_center_id: null }, two)).toBe(true);
    expect(needsAllocation({ cost_center_id: "l1" }, two)).toBe(false);
    expect(needsAllocation({ cost_center_id: null, entry_type: "travel" }, two)).toBe(false);
    expect(needsAllocation({ cost_center_id: null }, [{ po_number: "1" }, { po_number: "1" }])).toBe(false);
  });
});

describe("timeLineLabels", () => {
  it("labels by PO and line name", () => {
    const m = timeLineLabels([{ id: "a", name: "Sewer", po_number: "2542-1" }, { id: "b", name: "Repairs", po_number: null }]);
    expect(m.get("a")).toBe("PO 2542-1 · Sewer");
    expect(m.get("b")).toBe("Repairs");
  });
  it("tells duplicates apart by code, else a number", () => {
    const m = timeLineLabels([
      { id: "a", name: "Above Ground Plumbing", po_number: "SIMPRO-1", code: "AG1" },
      { id: "b", name: "Above Ground Plumbing", po_number: "SIMPRO-1", code: null },
      { id: "c", name: "Above Ground Plumbing", po_number: "SIMPRO-2" },
    ]);
    expect(m.get("a")).toBe("PO SIMPRO-1 · Above Ground Plumbing (AG1)");
    expect(m.get("b")).toBe("PO SIMPRO-1 · Above Ground Plumbing (2)");
    expect(m.get("c")).toBe("PO SIMPRO-2 · Above Ground Plumbing");
  });
});
