import { describe, it, expect } from "vitest";
import { setupQuery, parseSetup } from "@/lib/job-setup-steps";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const CC = "33333333-3333-4333-8333-333333333333";

const read = (q: string) => {
  const p = new URLSearchParams(q);
  return (k: string) => p.get(k);
};

describe("job setup steps", () => {
  it("is empty when everything saved", () => {
    expect(setupQuery({ po: false, crewIds: null, costCentreId: null })).toBe("");
  });

  it("round-trips every failed step", () => {
    const q = setupQuery({ po: true, crewIds: [A, B], costCentreId: CC });
    expect(parseSetup(read(q))).toEqual({ steps: ["po", "crew", "cost_centre"], crewIds: [A, B], costCentreId: CC });
  });

  it("drops a crew of one and malformed ids", () => {
    expect(setupQuery({ po: false, crewIds: [A], costCentreId: "x" })).toBe("");
    expect(parseSetup(read("setup=crew,cost_centre,bogus&crew=not-a-uuid&cc=1"))).toEqual({ steps: [], crewIds: [], costCentreId: null });
  });

  it("never carries an amount", () => {
    const q = setupQuery({ po: true, crewIds: [A, B], costCentreId: CC });
    expect(q).not.toMatch(/amount|value|\$/i);
  });
});
