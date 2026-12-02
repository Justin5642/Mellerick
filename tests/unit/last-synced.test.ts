import { describe, it, expect } from "vitest";
import { lastSyncedLabel, loadCalendarLastSynced, loadXeroMirrorLastSynced } from "@/lib/last-synced";

// "Last synced …" labels (UX audit, Dec 2026): read as the caller, nothing shown when unreadable.
describe("lastSyncedLabel", () => {
  const now = new Date("2026-12-02T05:00:00Z"); // 4 pm Melbourne
  it("says today with the time", () => {
    expect(lastSyncedLabel("2026-12-02T04:15:00Z", now)).toBe("Last synced today 3:15 pm");
  });
  it("names an earlier day", () => {
    expect(lastSyncedLabel("2026-11-30T04:15:00Z", now)).toBe("Last synced Mon 30 Nov, 3:15 pm");
  });
  it("is null with nothing to show", () => {
    expect(lastSyncedLabel(null, now)).toBeNull();
    expect(lastSyncedLabel("garbage", now)).toBeNull();
  });
});

function db(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return { from: () => chain } as never;
}

describe("loaders", () => {
  it("take the latest stamp", async () => {
    expect(
      await loadCalendarLastSynced(
        db({ data: [{ calendar_last_synced_at: "2026-12-01T00:00:00Z" }, { calendar_last_synced_at: "2026-12-02T00:00:00Z" }], error: null }),
      ),
    ).toBe("2026-12-02T00:00:00Z");
  });
  it("answer null when RLS refuses or the table is missing", async () => {
    expect(await loadXeroMirrorLastSynced(db({ data: null, error: { code: "42P01" } }))).toBeNull();
    expect(await loadCalendarLastSynced(db({ data: [], error: null }))).toBeNull();
  });
});
