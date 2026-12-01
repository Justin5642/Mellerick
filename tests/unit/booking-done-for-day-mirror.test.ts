import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// "Done for the day" (1 Dec 2026): the web board and the phone's office
// Schedule tab must agree on which booking days are done.
// Only the header comment may differ; the imports must name the same things.
describe("lib/booking-done-for-day.ts and mobile/lib/bookingDoneForDay.ts", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").split("\n");

  it("are identical below the imports", () => {
    const body = (p: string) => {
      const lines = read(p);
      let lastImport = -1;
      lines.forEach((line, i) => {
        if (line.startsWith("import ")) lastImport = i;
      });
      expect(lastImport).toBeGreaterThan(-1);
      return lines.slice(lastImport + 1).join("\n");
    };
    expect(body("mobile/lib/bookingDoneForDay.ts")).toBe(body("lib/booking-done-for-day.ts"));
  });

  it("import the same lines", () => {
    const imports = (p: string) => read(p).filter((l) => l.startsWith("import "));
    expect(imports("mobile/lib/bookingDoneForDay.ts")).toEqual(imports("lib/booking-done-for-day.ts"));
  });
});
