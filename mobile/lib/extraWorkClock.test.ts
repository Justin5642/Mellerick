import { planExtraWorkFinish, planExtraWorkStart } from "./extraWorkClock";

const open = { id: "te1", clockInIso: "2026-12-20T01:00:00.000Z", costCenterId: "cc1", extraWorkId: null };

describe("planExtraWorkStart", () => {
  it("switches when clocked on, keeping the stage's cost centre", () => {
    expect(planExtraWorkStart("ew1", open, "2026-12-20T02:00:00.000Z")).toEqual({ kind: "switch", atIso: "2026-12-20T02:00:00.000Z", costCenterId: "cc1" });
  });
  it("never ends the entry at or before its own start (the clock may lie)", () => {
    expect(planExtraWorkStart("ew1", open, "2026-12-20T00:30:00.000Z")).toMatchObject({ atIso: "2026-12-20T01:00:01.000Z" });
  });
  it("clocks on when not clocked on", () => {
    expect(planExtraWorkStart("ew1", null, "2026-12-20T02:00:00.000Z")).toEqual({ kind: "clock-on", atIso: "2026-12-20T02:00:00.000Z" });
  });
  it("does nothing to the clock when already on this extra work", () => {
    expect(planExtraWorkStart("ew1", { ...open, extraWorkId: "ew1" }, "2026-12-20T02:00:00.000Z")).toEqual({ kind: "already" });
  });
});

describe("planExtraWorkFinish", () => {
  const onIt = { id: "te2", clockInIso: "2026-12-20T02:00:00.000Z", costCenterId: "cc1", extraWorkId: "ew1" };
  const now = "2026-12-20T03:00:00.000Z";
  it("switches back to the remembered stage", () => {
    expect(planExtraWorkFinish("ew1", onIt, { timeEntryId: "te2", wasClockedOn: true, costCenterId: "cc9" }, now)).toEqual({ kind: "switch-back", atIso: now, costCenterId: "cc9" });
  });
  it("clocks off when they weren't on the clock before", () => {
    expect(planExtraWorkFinish("ew1", onIt, { timeEntryId: "te2", wasClockedOn: false, costCenterId: null }, now)).toEqual({ kind: "clock-off", atIso: now });
  });
  it("recognises the entry by the remembered id when the column isn't known", () => {
    expect(planExtraWorkFinish("ew1", { ...onIt, extraWorkId: null }, { timeEntryId: "te2", wasClockedOn: false, costCenterId: null }, now).kind).toBe("clock-off");
  });
  it("with nothing remembered, goes back to the stage (never stops a clock that was running)", () => {
    expect(planExtraWorkFinish("ew1", onIt, null, now)).toEqual({ kind: "switch-back", atIso: now, costCenterId: "cc1" });
  });
  it("leaves the clock alone when clocked off or on something else", () => {
    expect(planExtraWorkFinish("ew1", null, null, now).kind).toBe("none");
    expect(planExtraWorkFinish("ew1", { ...onIt, id: "te9", extraWorkId: null }, { timeEntryId: "te2", wasClockedOn: true, costCenterId: null }, now).kind).toBe("none");
  });
});
