jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

const mockFiles = new Set<string>();
jest.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///docs/",
  makeDirectoryAsync: jest.fn(async () => {}),
  copyAsync: jest.fn(async ({ to }: { to: string }) => {
    mockFiles.add(to);
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
  getInfoAsync: jest.fn(async (uri: string) => ({ exists: mockFiles.has(uri) })),
}));

let mockId = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `id-${++mockId}` }));

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  INTENT_MAX_AGE_MS,
  clearDraft,
  draftUri,
  freshIntent,
  loadDraft,
  parseDrafts,
  rememberCameraIntent,
  saveDraft,
  setDraftCoords,
  takeCameraIntent,
} from "./photoDraft";

beforeEach(async () => {
  mockFiles.clear();
  await AsyncStorage.clear();
});

const at = new Date("2026-12-14T03:00:00Z");

describe("unsaved camera photos", () => {
  it("keeps a copy of the photo per job until it is saved or discarded", async () => {
    const d = await saveDraft("job1", "file:///cache/camera.jpg", { capturedAt: at, coords: null, photoType: "before" });
    expect(mockFiles.has(draftUri(d))).toBe(true);
    expect(draftUri(d)).toMatch(/^file:\/\/\/docs\/photo-drafts\/.+\.jpg$/);

    const back = await loadDraft("job1");
    expect(back).toMatchObject({ jobId: "job1", photoType: "before", capturedAt: at.toISOString(), coords: null });
    expect(await loadDraft("job2")).toBeNull();

    await setDraftCoords("job1", d.file, { lat: -37.6, lng: 145.0 });
    expect((await loadDraft("job1"))?.coords).toEqual({ lat: -37.6, lng: 145.0 });

    await clearDraft("job1", d.file);
    expect(await loadDraft("job1")).toBeNull();
    expect(mockFiles.has(draftUri(d))).toBe(false);
  });

  it("a newer photo for the same job replaces the older copy", async () => {
    const a = await saveDraft("job1", "file:///cache/a.jpg", { capturedAt: at, coords: null, photoType: "general" });
    const b = await saveDraft("job1", "file:///cache/b.jpg", { capturedAt: at, coords: null, photoType: "after" });
    expect(mockFiles.has(draftUri(a))).toBe(false);
    expect((await loadDraft("job1"))?.file).toBe(b.file);
    // Clearing the OLD file name does not drop the newer photo.
    await clearDraft("job1", a.file);
    expect((await loadDraft("job1"))?.file).toBe(b.file);
  });

  it("forgets a draft whose file has gone", async () => {
    const d = await saveDraft("job1", "file:///cache/a.jpg", { capturedAt: at, coords: null, photoType: "general" });
    mockFiles.delete(draftUri(d));
    expect(await loadDraft("job1")).toBeNull();
    expect(parseDrafts(await AsyncStorage.getItem("photo-drafts:v1"))).toEqual({});
  });

  it("ignores junk in storage", () => {
    expect(parseDrafts("not json")).toEqual({});
    expect(parseDrafts(JSON.stringify({ j: { file: "../x.jpg", capturedAt: at.toISOString() } }))).toEqual({});
    expect(parseDrafts(JSON.stringify({ j: { file: "x.jpg", capturedAt: "nope" } }))).toEqual({});
    expect(parseDrafts(JSON.stringify({ j: { file: "x.jpg", capturedAt: at.toISOString(), photoType: "weird" } })).j.photoType).toBe(
      "general"
    );
  });

  it("remembers which job the camera was opened for, once and only while recent", async () => {
    await rememberCameraIntent("job9", "after");
    expect(await takeCameraIntent()).toMatchObject({ jobId: "job9", photoType: "after" });
    expect(await takeCameraIntent()).toBeNull();

    const now = Date.now();
    expect(freshIntent(JSON.stringify({ jobId: "j", at: now - INTENT_MAX_AGE_MS - 1 }), now)).toBeNull();
    expect(freshIntent(JSON.stringify({ jobId: "j", at: now + 60_000 }), now)).toMatchObject({ jobId: "j" });
    expect(freshIntent("{", now)).toBeNull();
  });
});
