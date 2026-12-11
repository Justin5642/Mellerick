import { describe, it, expect } from "vitest";
import { creditNoteHref, creditTargets, isNegativeInvoice, parseCreditPrefill } from "@/lib/negative-invoice";

// Emma, 11 Dec 2026: a -$200 line made a negative tax invoice instead of a credit note.
describe("negative invoice → credit note", () => {
  it("a total below $0 is a credit, not an invoice", () => {
    expect(isNegativeInvoice(-200)).toBe(true);
    expect(isNegativeInvoice(-0.001)).toBe(false);
    expect(isNegativeInvoice(0)).toBe(false);
    expect(isNegativeInvoice(150)).toBe(false);
  });

  it("offers only issued invoices with something left to credit, newest first", () => {
    const t = creditTargets(
      [
        { id: "draft", invoice_number: 30, subtotal: 500, status: "draft" },
        { id: "cancel", invoice_number: 29, subtotal: 500, status: "cancelled" },
        { id: "full", invoice_number: 28, subtotal: 500, status: "sent", credited: 500 },
        { id: "a", invoice_number: 27, subtotal: 1000, status: "sent", credited: 250.5 },
        { id: "b", invoice_number: 31, subtotal: 300, status: "paid" },
        { id: "self", invoice_number: 32, subtotal: 300, status: "sent" },
        { id: "neg", invoice_number: 33, subtotal: -200, status: "sent" },
      ],
      "self"
    );
    expect(t).toEqual([
      { id: "b", invoice_number: 31, room: 300 },
      { id: "a", invoice_number: 27, room: 749.5 },
    ]);
  });

  it("links to the invoice with the amount (positive, ex GST) and description", () => {
    const href = creditNoteHref("inv-1", -200, "  Pipe returned  ");
    expect(href).toBe("/dashboard/invoices/inv-1?credit=200.00&credit_desc=Pipe+returned#credit-notes");
    const url = new URL(href, "https://x.test");
    expect(parseCreditPrefill(url.searchParams.get("credit"), url.searchParams.get("credit_desc"))).toEqual({
      amount: 200,
      description: "Pipe returned",
    });
  });

  it("ignores a missing, zero, negative or nonsense amount", () => {
    expect(parseCreditPrefill(null, null)).toBeNull();
    expect(parseCreditPrefill("0", null)).toBeNull();
    expect(parseCreditPrefill("-5", null)).toBeNull();
    expect(parseCreditPrefill("abc", null)).toBeNull();
    expect(parseCreditPrefill("12.345", null)).toEqual({ amount: 12.35, description: "" });
  });
});
