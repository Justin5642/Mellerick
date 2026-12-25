import { describe, it, expect, vi, beforeEach } from "vitest";

// The Xero hours sync (lib/xero-hours-sync.ts): Xero mocked through an injected
// reader, the database an in-memory fake. HOURS ONLY are stored — no wage,
// rate, tax or super key ever reaches a write.

vi.mock("@/lib/xero", () => ({ getRefreshedXero: vi.fn() }));

import { syncHoursFromXero, HoursAccessError, HOURS_SCOPE_SENTENCE, MAX_PAYSLIPS_PER_RUN, endsFromClause } from "@/lib/xero-hours-sync";
import { PayrollAccessError } from "@/lib/xero-payroll-import";

type Row = Record<string, any>;

function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = { ...seed };
  const writes: { table: string; op: string; rows: Row[] }[] = [];
  const keyOf: Record<string, string[]> = {
    xero_pay_calendars: ["id"],
    xero_payroll_employees: ["id"],
    xero_timesheet_hours: ["timesheet_id", "work_date"],
    xero_pay_runs: ["id"],
    xero_payslip_hours: ["payslip_id"],
    hours_gap_state: ["id"],
  };
  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: { kind: string; payload?: any; opts?: any } = { kind: "select" };
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => (filters.push((r) => r[c] === v), q),
      gte: (c: string, v: any) => (filters.push((r) => r[c] >= v), q),
      in: (c: string, v: any[]) => (filters.push((r) => v.includes(r[c])), q),
      not: (c: string, _op: string, list: string) => {
        const ids = list.replace(/[()"]/g, "").split(",");
        filters.push((r) => !ids.includes(r[c]));
        return q;
      },
      order: () => q,
      upsert: (payload: any, opts?: any) => ((op = { kind: "upsert", payload, opts }), q),
      update: (payload: any) => ((op = { kind: "update", payload }), q),
      delete: () => ((op = { kind: "delete" }), q),
      then: (resolve: (v: any) => void) => resolve(run()),
    };
    function run() {
      const list = (tables[table] ??= []);
      const match = (r: Row) => filters.every((f) => f(r));
      if (op.kind === "select") return { data: list.filter(match), error: null };
      if (op.kind === "update") {
        const hit = list.filter(match);
        hit.forEach((r) => Object.assign(r, op.payload));
        writes.push({ table, op: "update", rows: [op.payload] });
        return { data: null, error: null };
      }
      if (op.kind === "delete") {
        tables[table] = list.filter((r) => !match(r));
        writes.push({ table, op: "delete", rows: [] });
        return { data: null, error: null };
      }
      const rows = (Array.isArray(op.payload) ? op.payload : [op.payload]) as Row[];
      const key = keyOf[table] ?? ["id"];
      for (const row of rows) {
        const existing = list.find((r) => key.every((k) => r[k] === row[k]));
        if (existing) {
          if (!op.opts?.ignoreDuplicates) Object.assign(existing, row);
        } else list.push({ fetched: table === "xero_payslip_hours" ? false : undefined, ...row });
      }
      writes.push({ table, op: "upsert", rows });
      return { data: null, error: null };
    }
    return q;
  }
  return { db: { from } as any, tables, writes };
}

const EMPLOYEES = [
  { employeeID: "e1", firstName: "Dave", lastName: "Smith", email: "dave@example.test", payrollCalendarID: "cal" },
  { employeeID: "e2", firstName: "Nobody", lastName: "Here", payrollCalendarID: "cal" },
];

function fakeApi(over: Record<string, any> = {}) {
  const payslipCalls: string[] = [];
  const api = {
    getPayrollCalendars: vi.fn(async () => ({ body: { payrollCalendars: [{ payrollCalendarID: "cal", name: "Weekly", calendarType: "WEEKLY", startDate: "2026-11-30T00:00:00" }] } })),
    getEmployees: vi.fn(async () => ({ body: { employees: EMPLOYEES } })),
    getPayItems: vi.fn(async () => ({
      body: {
        payItems: {
          earningsRates: [{ earningsRateID: "ord", name: "Ordinary", earningsType: "ORDINARYTIMEEARNINGS", ratePerUnit: 45 }],
          leaveTypes: [{ leaveTypeID: "al", name: "Annual Leave", isPaidLeave: true }],
        },
      },
    })),
    getTimesheets: vi.fn(async () => ({
      body: { timesheets: [{ timesheetID: "t1", employeeID: "e1", startDate: "/Date(1797206400000+0000)/", status: "APPROVED", timesheetLines: [{ earningsRateID: "ord", numberOfUnits: [8, 8, 8, 8, 8, 0, 0] }] }] },
    })),
    getLeaveApplications: vi.fn(async () => ({ body: { leaveApplications: [] } })),
    getPayRuns: vi.fn(async () => ({
      body: { payRuns: [{ payRunID: "run1", payrollCalendarID: "cal", payRunPeriodStartDate: "2026-12-14T00:00:00", payRunPeriodEndDate: "2026-12-20T00:00:00", payRunStatus: "POSTED", wages: 9999 }] },
    })),
    getPayRun: vi.fn(async () => ({ body: { payRuns: [{ payslips: [{ payslipID: "ps1", employeeID: "e1", wages: 1800, tax: 400 }] }] } })),
    getPayslip: vi.fn(async (_t: string, id: string) => {
      payslipCalls.push(id);
      return { body: { payslip: { payslipID: id, employeeID: "e1", wages: 1800, tax: 400, super: 200, earningsLines: [{ earningsRateID: "ord", numberOfUnits: 40, ratePerUnit: 45 }] } } };
    }),
    ...over,
  };
  const reader = { xero: { payrollAUApi: api } as any, tenantId: "tenant", call: async (_w: string, fn: () => Promise<{ body: any }>) => (await fn()).body };
  return { api, reader, payslipCalls };
}

const seed = () => ({
  profiles: [
    { id: "s1", full_name: "Dave Smith", email: "dave@example.test", is_active: true },
    { id: "s2", full_name: "Other Person", email: "other@example.test", is_active: true },
  ],
  staff_cost_profiles: [{ staff_id: "s2", xero_employee_id: null as string | null }],
});

const MONEY_KEY = /rate|wage|tax|super|amount|salary|cost|price|paid|total/i;

describe("syncHoursFromXero", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores calendars, paired employees, timesheet days, pay runs and payslip hours — hours only", async () => {
    const { db, tables, writes } = fakeDb(seed());
    const { reader } = fakeApi();
    const result = await syncHoursFromXero(db, "2026-12-25", { reader: async () => reader as any });

    expect(result).toEqual({ employees: 2, matched: 1, timesheetDays: 5, payRuns: 1, payslipsRead: 1, payslipsLeft: 0 });
    expect(tables.xero_pay_calendars).toEqual([expect.objectContaining({ id: "cal", calendar_type: "WEEKLY", start_date: "2026-11-30" })]);
    expect(tables.xero_payroll_employees.find((e) => e.id === "e1")).toMatchObject({ staff_id: "s1", match_how: "email" });
    expect(tables.xero_payroll_employees.find((e) => e.id === "e2")).toMatchObject({ staff_id: null });
    expect(tables.xero_timesheet_hours.map((r) => [r.work_date, r.work_hours])).toEqual([
      ["2026-12-14", 8],
      ["2026-12-15", 8],
      ["2026-12-16", 8],
      ["2026-12-17", 8],
      ["2026-12-18", 8],
    ]);
    expect(tables.xero_payslip_hours).toEqual([expect.objectContaining({ payslip_id: "ps1", fetched: true, work_hours: 40, leave_hours: 0 })]);
    expect(tables.xero_pay_runs[0]).toMatchObject({ id: "run1", status: "POSTED", payslips_listed: true });
    expect(tables.hours_gap_state[0]).toMatchObject({ last_error: null });

    for (const w of writes) for (const row of w.rows) for (const key of Object.keys(row)) expect(key, `${w.table}.${key}`).not.toMatch(MONEY_KEY);
  });

  it("asks Xero for timesheets ending in the window", async () => {
    const { db } = fakeDb(seed());
    const { reader, api } = fakeApi();
    await syncHoursFromXero(db, "2026-12-25", { reader: async () => reader as any });
    expect((api.getTimesheets.mock.calls[0] as unknown[])[2]).toBe(endsFromClause("EndDate", "2026-10-12"));
  });

  it("reads at most MAX_PAYSLIPS_PER_RUN payslips and carries on next run", async () => {
    const many = Array.from({ length: MAX_PAYSLIPS_PER_RUN + 5 }, (_, i) => ({ payslipID: `ps${i}`, employeeID: "e1" }));
    const { db, tables } = fakeDb(seed());
    const first = fakeApi({ getPayRun: vi.fn(async () => ({ body: { payRuns: [{ payslips: many }] } })) });
    const r1 = await syncHoursFromXero(db, "2026-12-25", { reader: async () => first.reader as any });
    // One call listed the run's payslips, the rest read payslips.
    expect(r1.payslipsRead).toBe(MAX_PAYSLIPS_PER_RUN - 1);
    expect(r1.payslipsLeft).toBe(6);
    const second = fakeApi({ getPayRun: vi.fn() });
    const r2 = await syncHoursFromXero(db, "2026-12-25", { reader: async () => second.reader as any });
    expect(second.api.getPayRun).not.toHaveBeenCalled();
    expect(r2.payslipsRead).toBe(6);
    expect(r2.payslipsLeft).toBe(0);
    expect(tables.xero_payslip_hours.every((r) => r.fetched)).toBe(true);
    // Already-read payslips aren't read again.
    expect(second.payslipCalls.some((id) => first.payslipCalls.includes(id))).toBe(false);
  });

  it("no timesheet / pay run access → the reconnect sentence is stored and thrown", async () => {
    const { db, tables } = fakeDb(seed());
    await expect(
      syncHoursFromXero(db, "2026-12-25", {
        reader: async () => {
          throw new PayrollAccessError("nope");
        },
      })
    ).rejects.toBeInstanceOf(HoursAccessError);
    expect(tables.hours_gap_state[0].last_error).toBe(HOURS_SCOPE_SENTENCE);
    expect(HOURS_SCOPE_SENTENCE).toBe("Reconnect Xero (Settings → Xero) to allow reading timesheets and pay runs.");
  });

  it("a 403 mid-sync (the call wrapper's PayrollAccessError) gives the same sentence", async () => {
    const { db, tables } = fakeDb(seed());
    const { reader } = fakeApi();
    const denying = {
      ...reader,
      call: async (what: string, fn: () => Promise<{ body: any }>) => {
        if (what === "timesheets") throw new PayrollAccessError("Xero refused access to timesheets.");
        return (await fn()).body;
      },
    };
    await expect(syncHoursFromXero(db, "2026-12-25", { reader: async () => denying as any })).rejects.toBeInstanceOf(HoursAccessError);
    expect(tables.hours_gap_state[0].last_error).toBe(HOURS_SCOPE_SENTENCE);
  });

  it("an earlier link wins over email matching", async () => {
    const s = seed();
    s.staff_cost_profiles = [{ staff_id: "s2", xero_employee_id: "e1" }];
    const { db, tables } = fakeDb(s);
    const { reader } = fakeApi();
    await syncHoursFromXero(db, "2026-12-25", { reader: async () => reader as any });
    expect(tables.xero_payroll_employees.find((e) => e.id === "e1")).toMatchObject({ staff_id: "s2", match_how: "linked" });
  });
});
