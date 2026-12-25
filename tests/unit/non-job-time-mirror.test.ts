import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { NON_JOB_CODES } from "@/lib/hours-gap";

// The phone's non-job codes (mobile/lib/nonJobTime.ts) are the web's
// (lib/hours-gap.ts), and both match 0145's check (0145 — a draft, not applied yet).

describe("non-job codes", () => {
  it("the phone's list is the web's, byte for byte", () => {
    const block = (src: string) => src.slice(src.indexOf("export const NON_JOB_CODES"), src.indexOf("] as const;") + 11);
    expect(block(readFileSync("mobile/lib/nonJobTime.ts", "utf8"))).toBe(block(readFileSync("lib/hours-gap.ts", "utf8")));
  });

  it("0145's check lists exactly these codes", () => {
    const sql = readFileSync("supabase/migrations/0145_hours_gap.sql", "utf8");
    for (const c of NON_JOB_CODES) expect(sql).toContain(`'${c.code}'`);
  });
});
