import { clockedOnText, elapsedLabel } from "./ClockedOnBanner";

jest.mock("../lib/auth-context", () => ({ useAuth: () => ({ profile: null }) }));
jest.mock("../lib/data/DataProvider", () => ({ useDataLayer: () => null }));
jest.mock("../lib/data/reads/clock", () => ({ listMyOpenWorkEntries: jest.fn() }));
jest.mock("../lib/data/hooks/useTimeClock", () => ({ useTimeClock: () => ({}) }));
jest.mock("../lib/clockFix", () => ({ currentFix: jest.fn() }));

const clockIn = "2026-12-18T20:02:00.000Z"; // 7:02 am Melbourne (AEDT)
const at = (mins: number) => new Date(clockIn).getTime() + mins * 60_000;

describe("elapsedLabel", () => {
  it("minutes under an hour, padded minutes after", () => {
    expect(elapsedLabel(clockIn, at(0))).toBe("0m");
    expect(elapsedLabel(clockIn, at(45))).toBe("45m");
    expect(elapsedLabel(clockIn, at(125))).toBe("2h 05m");
  });
  it("never negative (phone clock behind)", () => {
    expect(elapsedLabel(clockIn, at(-3))).toBe("0m");
  });
});

describe("clockedOnText", () => {
  const entry = { entryId: "e1", jobId: "j1", clockInIso: clockIn, jobNumber: 1234, title: "Blocked drain", pinned: false };
  it("says how long, which job and since when", () => {
    expect(clockedOnText([entry], at(125))).toBe("On the clock 2h 05m — Job 1234 · since 7:02 am");
  });
  it("counts the others", () => {
    expect(clockedOnText([entry, { ...entry, entryId: "e2" }], at(5))).toBe("On the clock 5m — Job 1234 (+1 more) · since 7:02 am");
  });
  it("nothing when not clocked on", () => {
    expect(clockedOnText([])).toBeNull();
  });
});
