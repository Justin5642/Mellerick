import { homeClockOnKey, wantsAutoClockOn } from "./homeClockOn";

const entry = (key: string, status: string) => ({ key, job: { status } });

describe("homeClockOnKey", () => {
  it("picks the first of today's jobs", () => {
    expect(homeClockOnKey([entry("a", "scheduled"), entry("b", "scheduled")], 0)).toBe("a");
  });
  it("skips closed jobs", () => {
    expect(homeClockOnKey([entry("a", "completed"), entry("b", "on_hold"), entry("c", "in_progress")], 0)).toBe("c");
  });
  it("shows nothing while clocked on anywhere", () => {
    expect(homeClockOnKey([entry("a", "scheduled")], 1)).toBeNull();
  });
  it("shows nothing with no open job today", () => {
    expect(homeClockOnKey([], 0)).toBeNull();
    expect(homeClockOnKey([entry("a", "cancelled")], 0)).toBeNull();
  });
});

describe("wantsAutoClockOn", () => {
  it("is true only for 1", () => {
    expect(wantsAutoClockOn("1")).toBe(true);
    expect(wantsAutoClockOn(["1"])).toBe(true);
    expect(wantsAutoClockOn(undefined)).toBe(false);
    expect(wantsAutoClockOn("true")).toBe(false);
  });
});
