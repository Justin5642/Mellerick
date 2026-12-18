import { describe, expect, it } from "vitest";
import { savedLines, savedLineTotals } from "@/lib/new-form-lines";

const line = (name: string, quantity: string, unit_price: string) => ({ name, description: "", quantity, unit_price });

describe("New Invoice / New Quote saved lines", () => {
  it("header equals the sum of the saved lines (audit example)", () => {
    const lines = [line("Labour", "", "100"), line("", "1", "50")];
    expect(savedLines(lines)).toEqual([{ name: "Labour", description: null, quantity: 1, unit_price: 100 }]);
    expect(savedLineTotals(lines)).toEqual({ subtotal: 100, tax: 10, total: 110 });
  });

  it("keeps $0 lines and drops priceless ones", () => {
    const lines = [line("Free check", "1", "0"), line("Callout", "1", "")];
    expect(savedLines(lines).map((l) => l.name)).toEqual(["Free check"]);
    expect(savedLineTotals(lines)).toEqual({ subtotal: 0, tax: 0, total: 0 });
  });

  it("multiplies quantity by price per line, rounded to cents", () => {
    expect(savedLineTotals([line("Pipe", "3", "12.50"), line("Labour", "1.5", "95")])).toEqual({ subtotal: 180, tax: 18, total: 198 });
  });
});
