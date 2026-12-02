import { describe, expect, it } from "vitest";
import { isBilled, isOnPo, groupHours } from "@/lib/approved-hours";
import { poCoveredCostCentres, unbilledGroups } from "@/lib/invoice-hours";

// A minimal fake for .from(table).select().in(col, ids)
function fakeDb(tables: Record<string, any[]>) {
  return {
    from(table: string) {
      return {
        select() {
          return {
            in(col: string, ids: string[]) {
              return Promise.resolve({ data: (tables[table] ?? []).filter((r) => ids.includes(r[col])), error: null });
            },
          };
        },
      };
    },
  } as any;
}

const entry = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  staff_id: "s1",
  staff_name: "Dave",
  cost_center_id: "cc1",
  cost_center_name: "Sewer",
  entry_type: "work",
  clock_in: "2026-12-01T21:00:00Z",
  clock_out: "2026-12-02T05:00:00Z",
  invoice_id: null,
  ...over,
});

describe("hours allocated against a builder PO", () => {
  it("a line of a PO with a value covers its hours; a $0 PO does not", async () => {
    const db = fakeDb({
      po_cost_centers: [
        { id: "cc1", po_id: "po1" },
        { id: "cc2", po_id: "po2" },
      ],
      purchase_orders: [
        { id: "po1", po_number: "2542-1", total_value: 12000 },
        { id: "po2", po_number: "2542-2", total_value: 0 },
      ],
    });
    const covered = await poCoveredCostCentres(db, ["cc1", "cc2"]);
    expect(covered.get("cc1")).toBe("2542-1");
    expect(covered.has("cc2")).toBe(false);
  });

  it("PO hours are never hours to invoice; hours with no cost centre still are", () => {
    const onPo = entry({ on_po: "2542-1" });
    const loose = entry({ id: "e2", cost_center_id: null, cost_center_name: null, on_po: null });
    expect(isBilled(onPo)).toBe(true);
    expect(isOnPo(onPo)).toBe(true);
    expect(isBilled(loose)).toBe(false);
    const groups = unbilledGroups([onPo, loose] as any);
    expect(groups).toHaveLength(1);
    expect(groups[0].entryIds).toEqual(["e2"]);
    expect(groupHours([onPo] as any)).toHaveLength(1); // still counted as hours worked
  });

  it("hours already on an invoice stay billed there, not 'on the PO'", () => {
    expect(isOnPo(entry({ on_po: "2542-1", invoice_id: "inv1" }))).toBe(false);
  });
});
