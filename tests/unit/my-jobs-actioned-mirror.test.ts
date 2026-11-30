import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// My Jobs drops actioned jobs (30 Nov 2026): the web My Jobs page and the
// phone must agree on which jobs are hidden.
// Only the header comment may differ; the imports must name the same things.
describe("lib/my-jobs-actioned.ts and mobile/lib/myJobsActioned.ts", () => {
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
    expect(body("mobile/lib/myJobsActioned.ts")).toBe(body("lib/my-jobs-actioned.ts"));
  });

  it("import the same lines", () => {
    const imports = (p: string) => read(p).filter((l) => l.startsWith("import "));
    expect(imports("mobile/lib/myJobsActioned.ts")).toEqual(imports("lib/my-jobs-actioned.ts"));
  });
});
