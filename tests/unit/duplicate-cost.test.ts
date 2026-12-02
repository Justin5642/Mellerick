import { describe, it, expect } from "vitest";
import { duplicateCostMatches, duplicateCostWarning, sameSupplier } from "@/lib/duplicate-cost";

const orders = [
  { po_number: "PO-1001", vendor_name: "Reece Pty Ltd", invoice_number: "INV-778", amount: 412.5, status: "received" },
  { po_number: "PO-1002", vendor_name: "Boral", invoice_number: null, amount: null, status: "ordered" },
  { po_number: "PO-1003", vendor_name: "Boral", invoice_number: "B-9", amount: 100, status: "cancelled" },
];

describe("duplicate cost", () => {
  it("matches supplier + invoice number loosely", () => {
    expect(sameSupplier("REECE", "Reece Pty Ltd")).toBe(true);
    expect(sameSupplier("Boral", "Reece")).toBe(false);
    expect(duplicateCostMatches({ supplier_name: "reece", invoice_number: "inv 778", amount: "1" }, orders)).toEqual([{ poNumber: "PO-1001", reason: "invoice" }]);
  });

  it("matches the same amount ex GST", () => {
    expect(duplicateCostMatches({ supplier_name: "Someone", invoice_number: "", amount: "412.50" }, orders)).toEqual([{ poNumber: "PO-1001", reason: "amount" }]);
  });

  it("ignores cancelled orders, orders with no invoice, and other invoices", () => {
    expect(duplicateCostMatches({ supplier_name: "Boral", invoice_number: "B-9", amount: "100" }, orders)).toEqual([]);
    expect(duplicateCostMatches({ supplier_name: "Reece", invoice_number: "OTHER", amount: "5" }, orders)).toEqual([]);
  });

  it("says why", () => {
    expect(duplicateCostWarning([])).toBeNull();
    expect(duplicateCostWarning([{ poNumber: "PO-1001", reason: "invoice" }])).toMatch(/already recorded on PO-1001/);
    expect(duplicateCostWarning([{ poNumber: "PO-1001", reason: "amount" }])).toMatch(/same bill/);
  });
});
