import { loadNoteDraft, NOTE_DRAFT_MAX_AGE_MS, noteDraftKey, saveNoteDraft, type KeyValueStore } from "./noteDraft";

jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {} }));

function memory(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => void map.set(k, v),
    removeItem: async (k) => void map.delete(k),
  };
}

const NOW = 1_800_000_000_000;

describe("note drafts", () => {
  it("keys per job and per box", () => {
    expect(noteDraftKey("j1", "job")).not.toBe(noteDraftKey("j1", "stage"));
    expect(noteDraftKey("j1", "job")).not.toBe(noteDraftKey("j2", "job"));
  });

  it("keeps and returns the text with its extra", async () => {
    const s = memory();
    await saveNoteDraft(s, "k", "Found a cracked pipe", "rough_in", NOW);
    expect(await loadNoteDraft(s, "k", NOW + 1000)).toEqual({ text: "Found a cracked pipe", extra: "rough_in" });
  });

  it("removes the draft when the box is emptied", async () => {
    const s = memory();
    await saveNoteDraft(s, "k", "x", null, NOW);
    await saveNoteDraft(s, "k", "   ", null, NOW);
    expect(s.map.has("k")).toBe(false);
  });

  it("drops stale or unreadable drafts", async () => {
    const s = memory();
    await saveNoteDraft(s, "k", "old", null, NOW - NOTE_DRAFT_MAX_AGE_MS - 1);
    expect(await loadNoteDraft(s, "k", NOW)).toEqual({ text: "", extra: null });
    expect(s.map.has("k")).toBe(false);
    s.map.set("k", "{bad");
    expect(await loadNoteDraft(s, "k", NOW)).toEqual({ text: "", extra: null });
    expect(s.map.has("k")).toBe(false);
  });

  it("never throws when storage fails", async () => {
    const broken: KeyValueStore = {
      getItem: async () => { throw new Error("io"); },
      setItem: async () => { throw new Error("full"); },
      removeItem: async () => { throw new Error("io"); },
    };
    await expect(saveNoteDraft(broken, "k", "text", null, NOW)).resolves.toBeUndefined();
    await expect(loadNoteDraft(broken, "k", NOW)).resolves.toEqual({ text: "", extra: null });
  });
});
