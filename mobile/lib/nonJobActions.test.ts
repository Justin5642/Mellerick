import { startNonJobTime, endNonJobTime, type NonJobDeps } from "./nonJobActions";
import { nonJobBannerText, openNonJobToShow, isNonJobCode } from "./nonJobTime";

jest.mock("@react-native-async-storage/async-storage", () => require("@react-native-async-storage/async-storage/jest/async-storage-mock"));

const NOW = "2026-12-21T22:00:00.000Z";

function fakeDeps() {
  const calls: string[] = [];
  const deps: NonJobDeps = {
    clockOffJob: async (i) => void calls.push(`offJob:${i.entryId}@${i.atIso}`),
    clockOnNonJob: async (i) => (calls.push(`onNonJob:${i.code}@${i.atIso}`), { id: "n-new", code: i.code, clockInIso: i.atIso }),
    clockOffNonJob: async (i) => void calls.push(`offNonJob:${i.entryId}@${i.atIso}`),
    remember: async (_s, o) => void calls.push(`remember:${o.id}`),
    forget: async () => void calls.push("forget"),
  };
  return { deps, calls };
}

describe("startNonJobTime", () => {
  it("clocks off open job time first, at the same instant, then clocks on", async () => {
    const { deps, calls } = fakeDeps();
    const r = await startNonJobTime(deps, { staffId: "s1", code: "yard_loading", nowIso: NOW, openWork: [{ entryId: "t1", clockInIso: "2026-12-21T20:00:00Z" }], openNonJob: null });
    expect(calls).toEqual([`offJob:t1@${NOW}`, `onNonJob:yard_loading@${NOW}`, "remember:n-new"]);
    expect(r.closedJobEntries).toEqual(["t1"]);
  });

  it("switching code ends the open non-job entry first", async () => {
    const { deps, calls } = fakeDeps();
    await startNonJobTime(deps, { staffId: "s1", code: "supplier_pickup", nowIso: NOW, openWork: [], openNonJob: { id: "n1", code: "yard_loading", clockInIso: "2026-12-21T21:00:00Z" } });
    expect(calls[0]).toBe(`offNonJob:n1@${NOW}`);
  });

  it("ending clocks off and forgets the queued marker", async () => {
    const { deps, calls } = fakeDeps();
    await endNonJobTime(deps, { staffId: "s1", open: { id: "n1", code: "travel", clockInIso: "2026-12-21T21:00:00Z" }, nowIso: NOW });
    expect(calls).toEqual([`offNonJob:n1@${NOW}`, "forget"]);
  });
});

describe("what the banner shows", () => {
  const read = { id: "a", code: "yard_loading", clockInIso: "2026-12-21T20:02:00Z" };
  const queued = { id: "b", code: "training_toolbox", clockInIso: "2026-12-21T21:00:00Z" };
  it("prefers the synced entry, falls back to a still-queued one, hides ones clocked off here", () => {
    expect(openNonJobToShow(read, queued, true, new Set())).toBe(read);
    expect(openNonJobToShow(null, queued, true, new Set())).toBe(queued);
    expect(openNonJobToShow(null, queued, false, new Set())).toBeNull();
    expect(openNonJobToShow(read, null, false, new Set(["a"]))).toBeNull();
  });
  it("reads plainly, in Melbourne time", () => {
    expect(nonJobBannerText(read)).toBe("On non-job time: Yard / loading · since 7:02 am");
    expect(isNonJobCode("travel")).toBe(true);
    expect(isNonJobCode("lunch")).toBe(false);
  });
});
