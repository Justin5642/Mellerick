import { hoursLinesRemoved } from "./invoiceHours";

describe("hoursLinesRemoved", () => {
  const h = { source: "hours" as const };
  const plain = { source: null };
  it("is false when every hours line is kept (edits and added lines are fine)", () => {
    expect(hoursLinesRemoved([h, plain], [h, plain, plain])).toBe(false);
    expect(hoursLinesRemoved([plain], [])).toBe(false);
    expect(hoursLinesRemoved([], [{}])).toBe(false);
  });
  it("is true when an hours line was removed", () => {
    expect(hoursLinesRemoved([h, h, plain], [h, plain])).toBe(true);
    expect(hoursLinesRemoved([h], [plain])).toBe(true);
  });
});
