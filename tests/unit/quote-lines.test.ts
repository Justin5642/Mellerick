import { describe, expect, it } from "vitest";
import { unpricedLines } from "@/lib/quote-lines";

describe("unpricedLines", () => {
  it("flags named lines without a price, not blank rows or $0 lines", () => {
    const lines = [
      { name: "Labour", unit_price: "120" },
      { name: "Callout", unit_price: "" },
      { name: "", unit_price: "" },
      { name: "Free inspection", unit_price: "0" },
      { name: "Parts", unit_price: "abc" },
      { name: "  ", unit_price: "" },
    ];
    expect([...unpricedLines(lines)]).toEqual([1, 4]);
  });
});
