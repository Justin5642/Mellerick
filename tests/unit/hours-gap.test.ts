import { describe, it, expect } from "vitest";
import {
  buildHoursGap,
  classifyEarningsRate,
  clockProblems,
  completedPeriods,
  gapDollars,
  gapFigures,
  hoursGapCsv,
  leaveDayRows,
  mainCalendar,
  payPeriodFor,
  payslipHours,
  periodReadyToEmail,
  splitByDay,
  timesheetDayRows,
  type ClockEntry,
  type HoursGapInput,
  type TimesheetDayRow,
} from "@/lib/hours-gap";
import { buildHoursGapEmail } from "@/lib/hours-gap-email";

const WEEKLY = { calendar_type: "WEEKLY", start_date: "2026-11-30" }; // a Monday

describe("pay periods on the Xero pay calendar", () => {
  it("weekly periods repeat from the calendar's start date", () => {
    expect(payPeriodFor(WEEKLY, "2026-12-16")).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(payPeriodFor(WEEKLY, "2026-12-14")).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    // Before the calendar's start date works too.
    expect(payPeriodFor(WEEKLY, "2026-11-29")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
  });

  it("follows a Wednesday-start calendar and fortnights", () => {
    expect(payPeriodFor({ calendar_type: "WEEKLY", start_date: "2026-12-02" }, "2026-12-08")).toEqual({ start: "2026-12-02", end: "2026-12-08" });
    expect(payPeriodFor({ calendar_type: "FORTNIGHTLY", start_date: "2026-11-30" }, "2026-12-20")).toEqual({ start: "2026-12-14", end: "2026-12-27" });
  });

  it("monthly calendars use calendar months; no calendar = Monday weeks", () => {
    expect(payPeriodFor({ calendar_type: "MONTHLY", start_date: "2026-01-01" }, "2026-02-14")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(payPeriodFor(null, "2026-12-24")).toEqual({ start: "2026-12-21", end: "2026-12-27" });
  });

  it("completed periods end before today, oldest first", () => {
    const p = completedPeriods(WEEKLY, "2026-12-25", 3);
    expect(p.map((x) => x.start)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(p[2].end).toBe("2026-12-20");
  });

  it("follows the calendar most employees are on", () => {
    const cals = [{ id: "a" }, { id: "b" }];
    expect(mainCalendar(cals, ["b", "b", "a"])?.id).toBe("b");
    expect(mainCalendar([], ["a"])).toBeNull();
  });
});

describe("classifying Xero hours", () => {
  it("ordinary and overtime are work, a 'public holiday' rate is a holiday, allowances are other", () => {
    expect(classifyEarningsRate({ name: "Ordinary Hours", earningsType: "ORDINARYTIMEEARNINGS" })).toBe("work");
    expect(classifyEarningsRate({ name: "Overtime x1.5", earningsType: "OVERTIMEEARNINGS" })).toBe("work");
    expect(classifyEarningsRate({ name: "Public Holiday Worked", earningsType: "ORDINARYTIMEEARNINGS" })).toBe("holiday");
    expect(classifyEarningsRate({ name: "Tool allowance", earningsType: "ALLOWANCE" })).toBe("other");
    expect(classifyEarningsRate(undefined)).toBe("other");
  });

  const rates = [
    { earningsRateID: "ord", name: "Ordinary", earningsType: "ORDINARYTIMEEARNINGS" },
    { earningsRateID: "ph", name: "Public holiday", earningsType: "ORDINARYTIMEEARNINGS" },
    { earningsRateID: "allow", name: "Travel allowance", earningsType: "ALLOWANCE" },
  ];

  it("turns a timesheet into one row per day from its start date", () => {
    const rows = timesheetDayRows(
      {
        timesheetID: "t1",
        employeeID: "e1",
        status: "approved",
        timesheetLines: [
          { earningsRateID: "ord", numberOfUnits: [8, 8, 0, 7.5, 0, 0, 0] },
          { earningsRateID: "ph", numberOfUnits: [0, 0, 7.6, 0, 0, 0, 0] },
          { earningsRateID: "allow", numberOfUnits: [1, 0, 0, 0, 0, 0, 0] },
        ],
      },
      "2026-12-14",
      rates
    );
    expect(rows.map((r) => [r.work_date, r.work, r.holiday, r.other])).toEqual([
      ["2026-12-14", 8, 0, 1],
      ["2026-12-15", 8, 0, 0],
      ["2026-12-17", 7.5, 0, 0],
      ["2026-12-16", 0, 7.6, 0],
    ]);
    expect(rows[0].status).toBe("APPROVED");
  });

  it("spreads leave over its weekdays and leaves unpaid leave out", () => {
    const rows = leaveDayRows({ xeroLeaveApplicationId: "L", xeroEmployeeId: "e1", start: "2026-12-18", end: "2026-12-21", hours: 15.2, leaveType: "annual" });
    expect(rows.map((r) => [r.work_date, r.leave])).toEqual([
      ["2026-12-18", 7.6],
      ["2026-12-21", 7.6],
    ]);
    expect(rows[0].timesheet_id).toBe("leave:L");
    const ph = leaveDayRows({ xeroLeaveApplicationId: "P", xeroEmployeeId: "e1", start: "2026-12-25", end: "2026-12-25", hours: 7.6, leaveType: "public_holiday" });
    expect(ph[0].holiday).toBe(7.6);
    expect(leaveDayRows({ xeroLeaveApplicationId: "U", xeroEmployeeId: "e1", start: "2026-12-18", end: "2026-12-18", hours: 7.6, leaveType: "other", unpaid: true })).toEqual([]);
  });

  it("reads a payslip's hours, leaving cashed-out leave out", () => {
    expect(
      payslipHours(
        {
          earningsLines: [{ earningsRateID: "ord", numberOfUnits: 30.4 }],
          timesheetEarningsLines: [{ earningsRateID: "ph", numberOfUnits: 7.6 }],
          leaveEarningsLines: [{ numberOfUnits: 7.6, payOutType: "DEFAULT" }, { numberOfUnits: 20, payOutType: "CASHEDOUT" }],
        },
        rates
      )
    ).toEqual({ work: 30.4, leave: 7.6, holiday: 7.6, other: 0 });
  });
});

describe("splitting clocks into Melbourne days", () => {
  it("splits an entry over Melbourne midnight", () => {
    // 22:00 → 02:00 Melbourne (AEDT, +11) on 14–15 Dec.
    const s = splitByDay({ clock_in: "2026-12-14T11:00:00Z", clock_out: "2026-12-14T15:00:00Z" }, "2026-12-25T00:00:00Z");
    expect(s).toEqual([
      { date: "2026-12-14", hours: 2 },
      { date: "2026-12-15", hours: 2 },
    ]);
  });

  it("runs an open entry to now, and ignores a backwards one", () => {
    expect(splitByDay({ clock_in: "2026-12-14T21:00:00Z", clock_out: null }, "2026-12-14T23:00:00Z")).toEqual([{ date: "2026-12-15", hours: 2 }]);
    expect(splitByDay({ clock_in: "2026-12-14T21:00:00Z", clock_out: "2026-12-14T20:00:00Z" }, "2026-12-15T00:00:00Z")).toEqual([]);
  });
});

describe("gap maths", () => {
  it("gap = worked paid − job hours, % of worked paid, flagged over the setting", () => {
    expect(gapFigures(38, 34.2, 5)).toEqual({ gap: 3.8, gapPct: 10, flagged: true });
    expect(gapFigures(38, 37, 5)).toEqual({ gap: 1, gapPct: 2.6, flagged: false });
    // Negative: more clocked than paid.
    expect(gapFigures(38, 40, 5)).toEqual({ gap: -2, gapPct: -5.3, flagged: true });
    // Nothing paid but clocked time: flagged, no %.
    expect(gapFigures(0, 3, 5)).toEqual({ gap: -3, gapPct: null, flagged: true });
  });

  it("dollars = gap × hourly × (1 + on-cost %)", () => {
    expect(gapDollars(3.8, 40, 30)).toBe(197.6);
    expect(gapDollars(-2, 40, 25)).toBe(-100);
  });
});

describe("data problems", () => {
  const job = (id: string, a: string, b: string | null): ClockEntry => ({ id, staff_id: "s1", kind: "job", clock_in: a, clock_out: b, job_id: "j" });
  const nj = (id: string, a: string, b: string | null): ClockEntry => ({ id, staff_id: "s1", kind: "non_job", clock_in: a, clock_out: b, code: "yard_loading" });

  it("finds an overlap across job and non-job time", () => {
    const p = clockProblems([job("1", "2026-12-14T21:00:00Z", "2026-12-15T01:00:00Z"), nj("2", "2026-12-15T00:30:00Z", "2026-12-15T02:00:00Z")], "2026-12-25", "2026-12-25T00:00:00Z");
    expect(p).toEqual([{ kind: "overlap", staffId: "s1", date: "2026-12-15", detail: "job time and Yard / loading overlap by 30 min" }]);
  });

  it("finds a missing clock-off from before today, not today's open entry", () => {
    const p = clockProblems([nj("1", "2026-12-14T21:00:00Z", null), job("2", "2026-12-24T21:00:00Z", null)], "2026-12-25", "2026-12-25T00:00:00Z");
    expect(p.filter((x) => x.kind === "missing_clock_off").map((x) => x.date)).toEqual(["2026-12-15"]);
  });

  it("back-to-back entries don't overlap", () => {
    expect(clockProblems([job("1", "2026-12-14T21:00:00Z", "2026-12-15T01:00:00Z"), nj("2", "2026-12-15T01:00:00Z", "2026-12-15T02:00:00Z")], "2026-12-25", "2026-12-25T00:00:00Z")).toEqual([]);
  });
});

const day = (date: string, work: number, extra: Partial<TimesheetDayRow> = {}): TimesheetDayRow => ({
  timesheet_id: "t1",
  xero_employee_id: "e1",
  work_date: date,
  status: "APPROVED",
  work,
  leave: 0,
  holiday: 0,
  other: 0,
  ...extra,
});

// Melbourne 07:00–15:00 on a date (AEDT): 20:00Z the day before.
const shift = (id: string, date: string, hours: number, kind: "job" | "non_job" = "job", staff = "s1"): ClockEntry => {
  const startMs = Date.parse(`${date}T07:00:00+11:00`);
  return {
    id,
    staff_id: staff,
    kind,
    clock_in: new Date(startMs).toISOString(),
    clock_out: new Date(startMs + hours * 3_600_000).toISOString(),
    code: kind === "non_job" ? "supplier_pickup" : null,
    job_id: kind === "job" ? "j1" : null,
  };
};

function input(over: Partial<HoursGapInput> = {}): HoursGapInput {
  return {
    period: { start: "2026-12-14", end: "2026-12-20" },
    todayKey: "2026-12-25",
    nowIso: "2026-12-25T00:00:00Z",
    flagPct: 5,
    links: [
      { xero_employee_id: "e1", staff_id: "s1", name: "Dave Xero" },
      { xero_employee_id: "e2", staff_id: null, name: "Unpaired Person" },
    ],
    staff: [
      { id: "s1", full_name: "Dave Smith" },
      { id: "s9", full_name: "Zed Nolink" },
    ],
    timesheetDays: [
      day("2026-12-14", 8),
      day("2026-12-15", 8),
      day("2026-12-16", 8),
      day("2026-12-17", 7.6, { work: 0, leave: 7.6, timesheet_id: "leave:L" }),
      day("2026-12-18", 0, { holiday: 7.6 }),
    ],
    payRuns: [],
    payslips: [],
    entries: [shift("a", "2026-12-14", 7), shift("b", "2026-12-15", 6), shift("c", "2026-12-15", 1, "non_job"), shift("z", "2026-12-14", 4, "job", "s9")],
    ...over,
  };
}

describe("buildHoursGap", () => {
  it("works the gap per person per pay week, leave and holidays out of worked paid", () => {
    const r = buildHoursGap(input());
    expect(r.people).toHaveLength(1);
    const p = r.people[0];
    expect(p.name).toBe("Dave Smith");
    expect([p.paid, p.work, p.leave, p.holiday, p.job, p.nonJob]).toEqual([39.2, 24, 7.6, 7.6, 13, 1]);
    expect([p.gap, p.gapPct, p.flagged]).toEqual([11, 45.8, true]);
    expect(p.nonJobByCode).toEqual({ supplier_pickup: 1 });
    expect(p.gapDollars).toBeNull();
    expect(r.totals.gap).toBe(11);
    expect(r.totals.gapDollars).toBeNull();
  });

  it("lists clocked staff with no Xero pairing", () => {
    expect(buildHoursGap(input()).unmatchedStaff).toEqual([{ id: "s9", full_name: "Zed Nolink" }]);
  });

  it("flags a paid day with no clock-ons, and clock-ons with no paid hours", () => {
    const r = buildHoursGap(input({ entries: [shift("a", "2026-12-14", 7), shift("b", "2026-12-15", 6), shift("w", "2026-12-19", 3)] }));
    const kinds = r.problems.map((x) => `${x.kind}@${x.date}`);
    expect(kinds).toContain("paid_no_clock@2026-12-16");
    expect(kinds).toContain("clock_no_paid@2026-12-19");
    expect(r.people[0].days.find((d) => d.date === "2026-12-16")?.problems).toEqual(["paid_no_clock"]);
  });

  it("flags a day over 12 hours clocked", () => {
    const r = buildHoursGap(input({ entries: [shift("a", "2026-12-14", 9), shift("b", "2026-12-14", 4, "non_job")] }));
    expect(r.problems.some((x) => x.kind === "long_shift" && x.date === "2026-12-14")).toBe(true);
  });

  it("only APPROVED / PROCESSED timesheets count as paid", () => {
    const r = buildHoursGap(input({ timesheetDays: [day("2026-12-14", 8, { status: "DRAFT" })] }));
    expect(r.people[0].paid).toBe(0);
    expect(r.people[0].timesheet).toBe("draft");
  });

  it("checks timesheets against the posted payslip", () => {
    const r = buildHoursGap(
      input({
        payRuns: [{ id: "run", period_start: "2026-12-14", period_end: "2026-12-20", status: "POSTED" }],
        payslips: [{ pay_run_id: "run", xero_employee_id: "e1", work: 30.4, leave: 7.6, holiday: 7.6, other: 0 }],
      })
    );
    expect(r.problems.find((x) => x.kind === "payslip_mismatch")?.detail).toBe("Timesheets 39.2 h, payslip 45.6 h");
    const same = buildHoursGap(
      input({
        payRuns: [{ id: "run", period_start: "2026-12-14", period_end: "2026-12-20", status: "POSTED" }],
        payslips: [{ pay_run_id: "run", xero_employee_id: "e1", work: 24, leave: 7.6, holiday: 7.6, other: 0 }],
      })
    );
    expect(same.problems.some((x) => x.kind === "payslip_mismatch")).toBe(false);
  });

  it("dollars only with costs, and then sorts by gap cost", () => {
    const r = buildHoursGap(input({ costs: { rates: new Map([["s1", 40]]), onCostPct: 30 } }));
    expect(r.people[0].gapDollars).toBe(572);
    expect(r.totals.gapDollars).toBe(572);
  });

  it("CSV carries no dollars without costs", () => {
    const csv = hoursGapCsv(buildHoursGap(input()));
    expect(csv.split("\n")[0]).not.toContain("$");
    expect(csv).toContain("Dave Smith,2026-12-14,8,8");
  });

  it("is ready to email once the period's timesheets are all approved", () => {
    const r = buildHoursGap(input());
    expect(periodReadyToEmail(r, new Set(["e1"]), "2026-12-25")).toBe(true);
    expect(periodReadyToEmail(r, new Set(["e1"]), "2026-12-20")).toBe(false);
    const draft = buildHoursGap(input({ timesheetDays: [day("2026-12-14", 8, { status: "DRAFT" })] }));
    expect(periodReadyToEmail(draft, new Set(["e1"]), "2026-12-25")).toBe(false);
    expect(periodReadyToEmail(r, new Set(), "2026-12-25")).toBe(false);
  });

  it("the email has team totals, top people and the link, and escapes names", () => {
    const r = buildHoursGap(input({ staff: [{ id: "s1", full_name: "<b>Dave</b>" }], costs: { rates: new Map([["s1", 40]]), onCostPct: 30 } }));
    const e = buildHoursGapEmail(r, "https://example.test/dashboard/reports/hours-gap?week=2026-12-14");
    expect(e.subject).toContain("14 Dec – 20 Dec 2026");
    expect(e.subject).toContain("$572");
    expect(e.html).toContain("&lt;b&gt;Dave&lt;/b&gt;");
    expect(e.html).not.toContain("<b>Dave</b>");
    expect(e.text).toContain("https://example.test/dashboard/reports/hours-gap?week=2026-12-14");
  });
});
