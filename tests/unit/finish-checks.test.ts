import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cameraStagesAmong,
  clockedOnFinishedStage,
  hasCameraReportOn,
  isCameraStage,
  repairBookedOn,
  repairReportNote,
  repairReportProblem,
} from "@/lib/finish-checks";
import { checkCommentBody, waitingOn, type OfficeComment } from "@/lib/office-comments";
import { cleanVariationPo, variationsCustomerPo } from "@/lib/variation-po";
import { PO_NEEDED_LABEL, returnRequestSummary, validateReturnRequest } from "@/lib/return-visit";
import { planBookingSave, type JobBooking } from "@/lib/bookings";

// Justin's notebook, 8 Dec 2026 (migration 0140, a draft until applied).

describe("camera inspection report", () => {
  it("spots a camera stage by its own or its company cost centre's name", () => {
    expect(isCameraStage({ name: "Camera Inspection", companyName: null })).toBe(true);
    expect(isCameraStage({ name: "Stage 3", companyName: "CCTV camera" })).toBe(true);
    expect(isCameraStage({ name: "Sewer", companyName: "Below Ground Drainage" })).toBe(false);
  });
  it("picks only the camera stages among the ids", () => {
    const stages = [
      { id: "a", name: "Sewer" },
      { id: "b", name: "Camera Inspection" },
    ];
    expect(cameraStagesAmong(stages, ["a", "b", null]).map((s) => s.id)).toEqual(["b"]);
    expect(cameraStagesAmong(stages, ["a"])).toEqual([]);
  });
  it("needs a Camera Inspections document uploaded that Melbourne day", () => {
    const docs = [
      { folder: "camera_inspections", created_at: "2026-12-07T22:30:00Z" }, // Tue 8 Dec, 9:30 am Melbourne
      { folder: "plans", created_at: "2026-12-08T01:00:00Z" },
    ];
    expect(hasCameraReportOn(docs, "2026-12-08")).toBe(true);
    expect(hasCameraReportOn(docs, "2026-12-09")).toBe(false);
    expect(hasCameraReportOn([{ folder: "plans", created_at: "2026-12-08T01:00:00Z" }], "2026-12-08")).toBe(false);
  });
});

describe("repair report", () => {
  const booking = { starts_at: "2026-12-07T20:00:00Z", ends_at: "2026-12-08T04:30:00Z", daily: false };
  it("a repair booking occupying today needs one", () => {
    expect(repairBookedOn([{ ...booking, is_repair: true }], "2026-12-08")).toBe(true);
    expect(repairBookedOn([{ ...booking, is_repair: false }], "2026-12-08")).toBe(false);
    expect(repairBookedOn([{ ...booking, is_repair: true }], "2026-12-09")).toBe(false);
    expect(repairBookedOn(null, "2026-12-08")).toBe(false);
  });
  it("time on a finished stage is a repair", () => {
    const stages = [{ id: "s", completed_at: "2026-12-01T00:00:00Z" }, { id: "o", completed_at: null }];
    expect(clockedOnFinishedStage("s", stages)).toBe(true);
    expect(clockedOnFinishedStage("o", stages)).toBe(false);
    expect(clockedOnFinishedStage(null, stages)).toBe(false);
  });
  it("needs a note and a photo", () => {
    expect(repairReportProblem({ note: "", photosToday: 2 })).toMatch(/what you repaired/);
    expect(repairReportProblem({ note: "Replaced the junction", photosToday: 0 })).toMatch(/photo/);
    expect(repairReportProblem({ note: "Replaced the junction", photosToday: 1 })).toBeNull();
    expect(repairReportNote("  Fixed it properly  ")).toBe("Repair completed: Fixed it properly");
  });
});

describe("office comments", () => {
  const c = (id: string, createdAt: string, resolvedAt: string | null = null): OfficeComment => ({
    id,
    jobId: "j",
    body: id,
    authorName: null,
    createdAt,
    resolvedAt,
    resolvedByName: null,
  });
  it("waiting on = the newest comment not sorted", () => {
    expect(waitingOn([c("a", "2026-12-01T00:00:00Z"), c("b", "2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z")])?.id).toBe("a");
    expect(waitingOn([c("a", "2026-12-01T00:00:00Z"), c("b", "2026-12-02T00:00:00Z")])?.id).toBe("b");
    expect(waitingOn([])).toBeNull();
  });
  it("checks the body", () => {
    expect(checkCommentBody("  ")).toEqual({ ok: false, error: "Write what you're waiting on." });
    expect(checkCommentBody(" PO ")).toEqual({ ok: true, body: "PO" });
    expect(checkCommentBody("x".repeat(2001)).ok).toBe(false);
  });
});

describe("variation builder PO", () => {
  it("cleans and caps", () => {
    expect(cleanVariationPo("  4501-V2 ")).toEqual({ ok: true, value: "4501-V2" });
    expect(cleanVariationPo("   ")).toEqual({ ok: true, value: null });
    expect(cleanVariationPo("x".repeat(61)).ok).toBe(false);
  });
  it("is the invoice's PO only when the variations agree", () => {
    expect(variationsCustomerPo([{ builder_po_number: "V1" }, { builder_po_number: null }])).toBe("V1");
    expect(variationsCustomerPo([{ builder_po_number: "V1" }, { builder_po_number: "V2" }])).toBeNull();
    expect(variationsCustomerPo([{}])).toBeNull();
  });
});

describe("return visit — PO needed", () => {
  it("carries the tick and names it", () => {
    const v = validateReturnRequest({ reason: "not_finished", poNeeded: true });
    expect(v.ok && v.poNeeded).toBe(true);
    expect(returnRequestSummary({ reason: "not_finished", wanted_on: null, note: null, po_needed: true })).toBe(
      `${PO_NEEDED_LABEL} · Not finished · Not sure`,
    );
  });
});

describe("bookings — repair and variation (0140)", () => {
  const schedule = { startDateKey: "2026-12-08", endDateKey: "2026-12-08", startTime: "07:00", endTime: "15:30", allDay: true };
  it("a new row writes them only when set", () => {
    const plan = planBookingSave("j", [], [{ staffIds: ["t"], costCenterId: "cc", schedule, isRepair: true, variationId: "v" }]);
    expect(plan.inserts[0]).toMatchObject({ is_repair: true, variation_id: "v" });
    const plain = planBookingSave("j", [], [{ staffIds: ["t"], costCenterId: "cc", schedule, isRepair: false, variationId: null }]);
    expect("is_repair" in plain.inserts[0]).toBe(false);
    expect("variation_id" in plain.inserts[0]).toBe(false);
  });
  it("a saved booking patches only what changed, never when unknown", () => {
    const saved = planBookingSave("j", [], [{ staffIds: ["t"], costCenterId: "cc", schedule }]).inserts[0];
    const b = { ...saved, id: "b1", is_repair: false, variation_id: null } as JobBooking;
    const changed = planBookingSave("j", [b], [{ bookingId: "b1", staffIds: ["t"], costCenterId: "cc", schedule, isRepair: true, variationId: null }]);
    expect(changed.updates).toEqual([{ id: "b1", patch: { is_repair: true } }]);
    const unknown = planBookingSave("j", [b], [{ bookingId: "b1", staffIds: ["t"], costCenterId: "cc", schedule }]);
    expect(unknown.updates).toEqual([]);
  });
});

describe("lib/finish-checks.ts and mobile/lib/finishChecks.ts", () => {
  it("are identical from the first import", () => {
    const body = (p: string) => {
      const text = readFileSync(join(process.cwd(), p), "utf8");
      return text.slice(text.indexOf("import { dateKeyInBusinessTZ }"));
    };
    expect(body("mobile/lib/finishChecks.ts")).toBe(body("lib/finish-checks.ts"));
  });
});
