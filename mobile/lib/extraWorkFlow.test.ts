import { canFinish, canStart, parseQuantity, resumeStep } from "./extraWorkFlow";

const base = { status: "draft", note: "Broken pipe", started_at: null, finished_at: null };

describe("resumeStep", () => {
  it("starts a new entry at the before photo", () => expect(resumeStep(null, [])).toBe("before"));
  it("picks up where it was left", () => {
    expect(resumeStep({ ...base, note: null }, [])).toBe("before");
    expect(resumeStep({ ...base, note: null }, ["before"])).toBe("note");
    expect(resumeStep(base, ["before"])).toBe("work");
    expect(resumeStep({ ...base, status: "waiting_ok" }, ["before"])).toBe("work");
    expect(resumeStep({ ...base, started_at: "a", finished_at: "b" }, ["before"])).toBe("after");
    expect(resumeStep({ ...base, started_at: "a", finished_at: "b" }, ["before", "after"])).toBe("materials");
    expect(resumeStep({ ...base, status: "sent" }, [])).toBe("send");
  });
});

describe("Start / Finish", () => {
  it("no Start while an OK is awaited or refused, or once started", () => {
    expect(canStart(base)).toBe(true);
    expect(canStart({ ...base, status: "waiting_ok" })).toBe(false);
    expect(canStart({ ...base, status: "ok_refused" })).toBe(false);
    expect(canStart({ ...base, status: "ok_given" })).toBe(true);
    expect(canStart({ ...base, started_at: "a" })).toBe(false);
  });
  it("Finish only while started and not finished", () => {
    expect(canFinish({ ...base, started_at: "a" })).toBe(true);
    expect(canFinish({ ...base, started_at: "a", finished_at: "b" })).toBe(false);
    expect(canFinish(base)).toBe(false);
  });
});

it("parseQuantity", () => {
  expect(parseQuantity("2.5")).toBe(2.5);
  expect(parseQuantity("3,5")).toBe(3.5);
  expect(parseQuantity("0")).toBeNull();
  expect(parseQuantity("abc")).toBeNull();
});
