jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
import AsyncStorage from "@react-native-async-storage/async-storage";
import { queuedTruckLoads, withQueuedLoads, isQueuedLoad, countQueuedLoads } from "./truckLoadQueue";
import { M3_PRESETS, presetActive } from "./truckLoadPresets";
import { moneyFreeLoads, saveLoadsOffline, loadLoadsOffline, saveRunOffline, loadRunOffline } from "./truckLoadsCache";
import type { Operation } from "./data/outbox/types";

const op = (id: string, payload: Record<string, unknown>, status: Operation["status"] = "pending", createdAt = 1): Operation => ({
  kind: "side_effect",
  id,
  effect: "cartage-load",
  coalesceKey: `cartage-load:${payload.id}`,
  payload,
  status,
  attempts: 0,
  nextAttemptAt: 0,
  createdAt,
});

const load = (id: string, extra: Record<string, unknown> = {}) => ({
  jobId: "job-1",
  id,
  equipment_id: "truck-1",
  truckName: "Isuzu 8t",
  load_date: "2026-12-02",
  direction: "spoil_out",
  material: null,
  supplier_id: null,
  place: "Wollert tip",
  from_text: null,
  to_text: null,
  quantity: 8,
  unit: "m3",
  km: 22,
  docket_number: "1234",
  billing: "extra",
  ...extra,
});

describe("queuedTruckLoads", () => {
  it("turns pending ops into draft loads tagged queued, by job, oldest first", () => {
    const m = queuedTruckLoads([
      op("o2", load("l2"), "pending", 2),
      op("o1", load("l1"), "failed", 1),
      op("o3", load("l3", { jobId: "job-2" })),
    ]);
    expect(m.get("job-1")!.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(m.get("job-2")!.map((l) => l.id)).toEqual(["l3"]);
    const l = m.get("job-1")![0];
    expect(l).toMatchObject({ status: "draft", truck: "Isuzu 8t", quantity: 8, unit: "m3", billing: "extra", queued: true, has_docket_photo: false });
    expect(countQueuedLoads(m)).toBe(3);
  });

  it("leaves out sent and dead ops, other effects, and payloads without ids", () => {
    const other: Operation = { ...op("x", { jobId: "job-1", bookingId: "b" }), effect: "booking-missed" } as Operation;
    const m = queuedTruckLoads([op("d", load("l1"), "done"), op("x2", load("l2"), "dead"), other, op("n", { jobId: "job-1" })]);
    expect(m.size).toBe(0);
  });

  it("never carries a price", () => {
    const m = queuedTruckLoads([op("o", load("l1", { amount: 99, price: 5 }))]);
    // cost_centre is a name, not money (the server's TruckLoad shape has it too).
    const keys = Object.keys(m.get("job-1")![0]).filter((k) => k !== "cost_centre");
    expect(keys.some((k) => /amount|price|cost|rate|margin/i.test(k))).toBe(false);
  });
});

describe("withQueuedLoads", () => {
  it("adds queued loads the server doesn't have yet", () => {
    const q = queuedTruckLoads([op("a", load("l1")), op("b", load("l2"))]).get("job-1");
    const merged = withQueuedLoads([{ id: "l1" }, { id: "s9" }], q);
    expect(merged.map((l) => l.id)).toEqual(["l1", "s9", "l2"]);
    expect(isQueuedLoad(merged[0] as { queued?: unknown })).toBe(false);
    expect(isQueuedLoad(merged[2] as { queued?: unknown })).toBe(true);
    expect(withQueuedLoads([{ id: "x" }], undefined)).toEqual([{ id: "x" }]);
  });
});

describe("m³ presets", () => {
  it("offers 4, 6, 8 and 10 and knows which is picked", () => {
    expect([...M3_PRESETS]).toEqual([4, 6, 8, 10]);
    expect(presetActive("8", 8)).toBe(true);
    expect(presetActive("8,0", 8)).toBe(true);
    expect(presetActive("7.5", 8)).toBe(false);
    expect(presetActive("", 4)).toBe(false);
  });
});

describe("moneyFreeLoads", () => {
  it("drops the office's prices before the view is kept on the phone", () => {
    const view = {
      ready: true as const,
      isOffice: true,
      userId: "u",
      trucks: [],
      suppliers: [],
      quarryIncluded: null,
      defaults: { material_in: "included" as const, spoil_out: "extra" as const },
      siteLabel: null,
      loads: [],
      pricing: { companyMarginPct: 15, loads: {}, uninvoicedSigned: 1234 },
    };
    const kept = moneyFreeLoads(view);
    expect("pricing" in kept).toBe(false);
    expect(kept.isOffice).toBe(false);
    expect(JSON.stringify(kept)).not.toMatch(/1234|Margin/);
  });
});

describe("offline copies", () => {
  beforeEach(() => AsyncStorage.clear());

  it("keeps the truck loads view per user and job, without prices", async () => {
    const view = {
      ready: true as const,
      isOffice: true,
      userId: "u",
      trucks: [{ id: "t", name: "Isuzu" }],
      suppliers: [],
      quarryIncluded: null,
      defaults: { material_in: "included" as const, spoil_out: "extra" as const },
      siteLabel: "12 Smith St",
      loads: [],
      pricing: { companyMarginPct: 15, loads: {}, uninvoicedSigned: 50 },
    };
    await saveLoadsOffline("u", "job-1", view);
    const back = await loadLoadsOffline("u", "job-1");
    expect(back?.value.trucks).toEqual([{ id: "t", name: "Isuzu" }]);
    expect(back?.value).not.toHaveProperty("pricing");
    expect(await loadLoadsOffline("someone-else", "job-1")).toBeNull();
  });

  it("only gives back today's run for today", async () => {
    const dir = { trips: 0, tonnes: 0, m3: 0, loadUnits: 0, km: 0, materials: [] };
    const run = { ready: true as const, date: "2026-12-02", trucks: [], suppliers: [], jobs: [], otherJobs: [], totals: { in: dir, out: dir, trips: 0, tonnes: 0, m3: 0, km: 0 } };
    await saveRunOffline("u", run);
    expect((await loadRunOffline("u", "2026-12-02"))?.value.date).toBe("2026-12-02");
    expect(await loadRunOffline("u", "2026-12-03")).toBeNull();
  });
});
