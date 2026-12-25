const mockStore = new Map<string, string>();
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
}));

import { forgetStart, loadStart, parseMemory, rememberStart } from "./extraWorkMemory";

it("keeps well-formed, recent memories only", () => {
  const now = 20 * 24 * 3600 * 1000;
  const raw = JSON.stringify({
    a: { timeEntryId: "t1", wasClockedOn: true, costCenterId: "cc", at: now - 1000 },
    old: { timeEntryId: "t2", wasClockedOn: false, costCenterId: null, at: 0 },
    bad: { wasClockedOn: true, at: now },
  });
  expect(parseMemory(raw, now)).toEqual({ a: { timeEntryId: "t1", wasClockedOn: true, costCenterId: "cc", at: now - 1000 } });
  expect(parseMemory("not json", now)).toEqual({});
  expect(parseMemory(null, now)).toEqual({});
});

it("remembers Start per entry until Finish forgets it", async () => {
  await rememberStart("ew1", { timeEntryId: "t1", wasClockedOn: false, costCenterId: null });
  expect(await loadStart("ew1")).toEqual({ timeEntryId: "t1", wasClockedOn: false, costCenterId: null });
  expect(await loadStart("ew2")).toBeNull();
  await forgetStart("ew1");
  expect(await loadStart("ew1")).toBeNull();
});
