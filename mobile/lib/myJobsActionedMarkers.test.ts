jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

import AsyncStorage from "@react-native-async-storage/async-storage";
import { actionedMarkers, pruneMarkers, rememberJobActioned, PRUNE_DAYS } from "./myJobsActionedMarkers";

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe("My Jobs actioned markers", () => {
  it("remembers the action per user and job", async () => {
    const now = new Date().toISOString();
    await rememberJobActioned("me", "j1", now);
    await rememberJobActioned("someone-else", "j2", now);
    expect(await actionedMarkers("me")).toEqual([{ job_id: "j1", at: now }]);
    expect(await actionedMarkers("someone-else")).toEqual([{ job_id: "j2", at: now }]);
  });

  it("prunes markers older than the limit (and unreadable times)", () => {
    const now = Date.parse("2026-11-30T00:00:00Z");
    const old = new Date(now - (PRUNE_DAYS + 1) * 86_400_000).toISOString();
    const recent = new Date(now - 86_400_000).toISOString();
    expect(pruneMarkers({ a: old, b: recent, c: "garbage" }, now)).toEqual({ b: recent });
  });

  it("drops an old marker when read", async () => {
    const old = new Date(Date.now() - (PRUNE_DAYS + 2) * 86_400_000).toISOString();
    await AsyncStorage.setItem("myJobsActioned:me", JSON.stringify({ j1: old }));
    expect(await actionedMarkers("me")).toEqual([]);
    expect(JSON.parse((await AsyncStorage.getItem("myJobsActioned:me")) as string)).toEqual({});
  });

  it("never throws when storage does", async () => {
    jest.spyOn(AsyncStorage, "getItem").mockRejectedValue(new Error("blocked"));
    await expect(actionedMarkers("me")).resolves.toEqual([]);
    await expect(rememberJobActioned("me", "j1")).resolves.toBeUndefined();
  });
});
