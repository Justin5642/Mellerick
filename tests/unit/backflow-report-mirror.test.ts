import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The phone logs backflow tests from the report photo with the same rules as
// the web page and save route (lib/backflow-report.ts), so the form it queues
// offline is one the server will accept.
const body = (file: string, from: string) => {
  const src = readFileSync(join(process.cwd(), file), "utf8");
  return src.slice(src.indexOf(from));
};

describe("mobile/lib/backflowReport.ts", () => {
  it("is lib/backflow-report.ts byte for byte from the first export", () => {
    const start = "export const REPORT_FIELDS";
    expect(body("mobile/lib/backflowReport.ts", start)).toBe(body("lib/backflow-report.ts", start));
  });
});
