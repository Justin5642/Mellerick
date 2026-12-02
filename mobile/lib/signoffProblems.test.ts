import { customerSignoffProblems, stageProblem, NAME_MISSING, STAGES_STILL_LOADING } from "./signoffProblems";

describe("sign-off problems", () => {
  it("asks for the customer's name only when it's blank", () => {
    expect(customerSignoffProblems("  ")).toEqual({ name: NAME_MISSING });
    expect(customerSignoffProblems("Sam")).toEqual({});
  });

  it("says the stages are still loading, then the plan's own reason", () => {
    expect(stageProblem(true, { ok: false, problem: "Tick at least one stage." })).toBe(STAGES_STILL_LOADING);
    expect(stageProblem(false, { ok: false, problem: "Tick at least one stage." })).toBe("Tick at least one stage.");
    expect(stageProblem(false, { ok: true, stageIds: [], stageNames: [], closesJob: true, remainingNames: [] } as never)).toBeNull();
  });
});
