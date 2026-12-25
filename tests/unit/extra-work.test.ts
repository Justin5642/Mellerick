import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXTRA_WORK_CREW_RULE,
  EXTRA_WORK_CREW_STATUS,
  EXTRA_WORK_DO_NOT_START,
  EXTRA_WORK_STEP_TITLES,
  EXTRA_WORK_UNSENT,
  extraWorkFinishProblem,
  extraWorkHours,
  extraWorkSqlSentence,
  isOverdue,
  isUnsent,
  mustNotStart,
  noteProblem,
  queueOrder,
  stillOpenProblem,
  type ExtraWorkLike,
} from "@/lib/extra-work";

const base = (over: Partial<ExtraWorkLike>): ExtraWorkLike => ({
  id: "e",
  job_id: "j",
  raised_by: "u",
  status: "draft",
  outcome: null,
  created_at: "2026-12-14T00:00:00Z",
  ...over,
});

describe("extra work rules", () => {
  it("crew wording never says variation or warranty, nor money", () => {
    const crew = [
      EXTRA_WORK_CREW_RULE,
      EXTRA_WORK_DO_NOT_START,
      EXTRA_WORK_UNSENT,
      ...Object.values(EXTRA_WORK_CREW_STATUS),
      ...Object.values(EXTRA_WORK_STEP_TITLES),
    ].join(" ");
    expect(crew).not.toMatch(/variation|warranty|\$|price|cost|charge/i);
  });

  it("unsent entries block finishing for their own author only", () => {
    const entries = [base({ id: "a" }), base({ id: "b", raised_by: "other" }), base({ id: "c", status: "sent" })];
    expect(extraWorkFinishProblem(entries, "j", "u")).toBe(EXTRA_WORK_UNSENT);
    expect(extraWorkFinishProblem(entries, "j", "x")).toBeNull();
    expect(extraWorkFinishProblem([base({ status: "still_open" })], "j", "u")).toBeNull();
    expect(isUnsent(base({ status: "ok_given" }))).toBe(true);
    expect(isUnsent(base({ status: "waiting_ok" }))).toBe(false);
    expect(isUnsent(base({ status: "draft", outcome: "absorb" }))).toBe(false);
  });

  it("waits while an OK is outstanding or refused", () => {
    expect(mustNotStart({ status: "waiting_ok" })).toBe(true);
    expect(mustNotStart({ status: "ok_refused" })).toBe(true);
    expect(mustNotStart({ status: "ok_given" })).toBe(false);
  });

  it("checks the note and the still-open reason", () => {
    expect(noteProblem("  ")).not.toBeNull();
    expect(noteProblem("Moved a downpipe")).toBeNull();
    expect(stillOpenProblem("")).not.toBeNull();
    expect(stillOpenProblem("Waiting on a part")).toBeNull();
  });

  it("works out hours", () => {
    expect(extraWorkHours({ started_at: "2026-12-14T01:00:00Z", finished_at: "2026-12-14T02:30:00Z" })).toBe(1.5);
    expect(extraWorkHours({ started_at: "2026-12-14T02:00:00Z", finished_at: "2026-12-14T01:00:00Z" })).toBeNull();
    expect(extraWorkHours({ started_at: null, finished_at: null })).toBeNull();
  });

  it("highlights entries waiting more than one working day and sorts OK requests first", () => {
    // Sent Friday; Monday is one working day later, Tuesday two.
    const fri = base({ id: "f", status: "sent", sent_at: "2026-12-11T01:00:00Z" });
    expect(isOverdue(fri, Date.parse("2026-12-14T03:00:00Z"))).toBe(false);
    expect(isOverdue(fri, Date.parse("2026-12-15T03:00:00Z"))).toBe(true);
    expect(isOverdue(base({ status: "sent", outcome: "charge", sent_at: "2026-12-01T00:00:00Z" }), Date.now())).toBe(false);
    const ok = base({ id: "ok", status: "waiting_ok", created_at: "2026-12-15T00:00:00Z" });
    const fresh = base({ id: "n", status: "sent", sent_at: "2026-12-15T00:30:00Z" });
    expect(queueOrder([fresh, fri, ok], Date.parse("2026-12-15T03:00:00Z")).map((e) => e.id)).toEqual(["ok", "f", "n"]);
  });

  it("maps 0144's codes", () => {
    expect(extraWorkSqlSentence("MJ163")).toMatch(/amount/);
    expect(extraWorkSqlSentence("XX")).toBeNull();
  });

  it("is copied to the phone byte for byte", () => {
    const body = (p: string) => {
      const text = readFileSync(join(process.cwd(), p), "utf8");
      return text.slice(text.indexOf("export type ExtraWorkStatus"));
    };
    expect(body("mobile/lib/extraWork.ts")).toBe(body("lib/extra-work.ts"));
  });
});
