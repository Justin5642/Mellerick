import { describe, expect, it } from "vitest";
import { BULK_STATUSES, bulkConfirmText, summariseBulk } from "@/lib/jobs-bulk";

describe("BULK_STATUSES", () => {
  it("never offers Completed (that needs the open-stages check, one job at a time)", () => {
    expect(BULK_STATUSES.map((s) => s.value)).not.toContain("completed");
  });
});

describe("bulkConfirmText", () => {
  it("names the count and the new value", () => {
    expect(bulkConfirmText(3, "status", "On hold")).toBe("Change 3 jobs to On hold?");
    expect(bulkConfirmText(1, "priority", "Urgent")).toBe("Change 1 job to Urgent?");
  });
  it("warns about calendars when cancelling", () => {
    expect(bulkConfirmText(2, "status", "Cancelled")).toMatch(/^Cancel 2 jobs\?\n.*Google Calendar/);
  });
});

describe("summariseBulk", () => {
  it("all good", () => {
    expect(summariseBulk([{ ok: true, calendarSynced: true }, { ok: true, calendarSynced: true }])).toEqual({ tone: "success", text: "Updated 2 jobs" });
  });
  it("some failed, some calendars missed", () => {
    expect(summariseBulk([{ ok: true, calendarSynced: false }, { ok: false }, { ok: true, calendarSynced: true }])).toEqual({
      tone: "warning",
      text: "Updated 2 jobs · 1 job couldn't be changed · Google Calendar not updated for 1 job",
    });
  });
  it("nothing changed", () => {
    expect(summariseBulk([{ ok: false }]).tone).toBe("error");
  });
});
