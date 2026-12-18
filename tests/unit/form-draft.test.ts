import { describe, expect, it } from "vitest";
import { clearDraft, DRAFT_MAX_AGE_MS, draftSavedLabel, readDraft, sameAsBlank, writeDraft, type DraftStorage } from "@/lib/form-draft";

function memory(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

const NOW = Date.parse("2026-12-18T03:00:00Z"); // 2 pm Melbourne

describe("form drafts", () => {
  it("round-trips a draft", () => {
    const s = memory();
    expect(writeDraft(s, "k", 1, { title: "Burst pipe" }, NOW)).toBe(true);
    expect(readDraft(s, "k", 1, NOW + 1000)).toEqual({ data: { title: "Burst pipe" }, savedAt: NOW });
  });

  it("drops a draft from another form version, too old, or unreadable", () => {
    const s = memory();
    writeDraft(s, "k", 1, { a: 1 }, NOW);
    expect(readDraft(s, "k", 2, NOW)).toBeNull();
    expect(s.map.has("k")).toBe(false);

    writeDraft(s, "k", 1, { a: 1 }, NOW - DRAFT_MAX_AGE_MS - 1);
    expect(readDraft(s, "k", 1, NOW)).toBeNull();
    expect(s.map.has("k")).toBe(false);

    s.setItem("k", "{not json");
    expect(readDraft(s, "k", 1, NOW)).toBeNull();
    expect(s.map.has("k")).toBe(false);
  });

  it("drops a draft dated in the future (clock moved)", () => {
    const s = memory();
    writeDraft(s, "k", 1, { a: 1 }, NOW + 10 * 60_000);
    expect(readDraft(s, "k", 1, NOW)).toBeNull();
  });

  it("survives storage that throws (private mode, quota)", () => {
    const broken: DraftStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(writeDraft(broken, "k", 1, {}, NOW)).toBe(false);
    expect(readDraft(broken, "k", 1, NOW)).toBeNull();
    expect(() => clearDraft(broken, "k")).not.toThrow();
    expect(readDraft(null, "k", 1, NOW)).toBeNull();
  });

  it("knows a blank form", () => {
    const blank = { title: "", lines: [{ name: "" }] };
    expect(sameAsBlank({ title: "", lines: [{ name: "" }] }, blank)).toBe(true);
    expect(sameAsBlank({ title: "x", lines: [{ name: "" }] }, blank)).toBe(false);
  });

  it("labels when the draft was saved, in Melbourne time", () => {
    expect(draftSavedLabel(NOW - 60_000, NOW)).toBe("today 1:59 pm");
    expect(draftSavedLabel(NOW - 24 * 3600_000, NOW)).toBe("yesterday 2:00 pm");
    expect(draftSavedLabel(NOW - 3 * 24 * 3600_000, NOW)).toBe("Tue 15 Dec, 2:00 pm");
  });
});
