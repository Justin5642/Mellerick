import { describe, it, expect } from "vitest";
import {
  clockLabel,
  dayResizeBlockedReason,
  dayResizeEdgeMinutes,
  dayResizeEdges,
  dayResizeShape,
  planDayResize,
  snapMinutes,
} from "@/components/schedule/day-resize";
import { fromBusinessInputValue, toBusinessInputValue } from "@/lib/date";
import { scheduleDays } from "@/lib/scheduling";
import { bookingWindow } from "@/lib/bookings";
import type { BoardBooking } from "@/components/schedule/board-model";

const at = (local: string) => fromBusinessInputValue(local);
const local = (iso: string | null) => (iso ? toBusinessInputValue(iso).slice(0, 16) : null);

const booking = (over: Partial<BoardBooking> = {}): BoardBooking =>
  ({
    id: "b1",
    job_id: "j1",
    staff_id: "dave",
    cost_center_id: null,
    starts_at: at("2026-11-30T07:00"),
    ends_at: at("2026-11-30T15:30"),
    daily: false,
    all_day: true,
    ...over,
  }) as BoardBooking;

describe("snapping and labels", () => {
  it("snaps to 15 minutes inside the day", () => {
    expect(snapMinutes(7 * 60 + 7)).toBe(7 * 60);
    expect(snapMinutes(7 * 60 + 8)).toBe(7 * 60 + 15);
    expect(snapMinutes(-40)).toBe(0);
    expect(snapMinutes(24 * 60 + 30)).toBe(23 * 60 + 59);
  });
  it("labels 12-hour without am/pm", () => {
    expect(clockLabel(7 * 60)).toBe("7:00");
    expect(clockLabel(14 * 60 + 45)).toBe("2:45");
    expect(clockLabel(12 * 60)).toBe("12:00");
  });
});

describe("shapes and handles", () => {
  it("tells single, daily and span apart", () => {
    expect(dayResizeShape(booking())).toBe("single");
    expect(dayResizeShape(booking({ daily: true, ends_at: at("2026-12-02T15:30") }))).toBe("daily");
    expect(dayResizeShape(booking({ starts_at: at("2026-11-30T20:00"), ends_at: at("2026-12-01T04:00") }))).toBe("span");
  });
  it("a span has its start on the first day and its end on the last", () => {
    const span = booking({ starts_at: at("2026-11-30T20:00"), ends_at: at("2026-12-01T04:00") });
    expect(dayResizeEdges(span, 1, 2)).toEqual({ start: true, end: false });
    expect(dayResizeEdges(span, 2, 2)).toEqual({ start: false, end: true });
    expect(dayResizeEdges(booking({ daily: true, ends_at: at("2026-12-02T15:30") }), 2, 3)).toEqual({ start: true, end: true });
  });
  it("blocks closed jobs, unsaved, running and start-only bookings", () => {
    expect(dayResizeBlockedReason({ status: "completed" }, booking())).toMatch(/completed/);
    expect(dayResizeBlockedReason({ status: "scheduled" }, booking({ id: "pending:x" }))).toMatch(/saving/);
    expect(dayResizeBlockedReason({ status: "scheduled" }, booking({ running: true }))).toMatch(/clocked on/);
    expect(dayResizeBlockedReason({ status: "scheduled" }, booking({ ends_at: null }))).toMatch(/no end/);
    expect(dayResizeBlockedReason({ status: "scheduled" }, booking())).toBeNull();
  });
  it("reads the grabbed edge's minutes", () => {
    expect(dayResizeEdgeMinutes(booking(), "start")).toBe(420);
    expect(dayResizeEdgeMinutes(booking(), "end")).toBe(930);
  });
});

describe("planDayResize", () => {
  it("moves a single day's end, snapped, and drops All day", () => {
    const plan = planDayResize(booking(), "end", 14 * 60 + 50);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(local(plan.window.starts_at)).toBe("2026-11-30T07:00");
    expect(local(plan.window.ends_at)).toBe("2026-11-30T14:45");
    expect(plan.window.all_day).toBe(false);
    expect(plan.window.daily).toBe(false);
    expect(plan.label).toBe("7:00 – 2:45");
    expect(plan.everyDay).toBe(false);
    expect(plan.changed).toBe(true);
  });

  it("moves the start", () => {
    const plan = planDayResize(booking(), "start", 6 * 60 + 30);
    expect(plan.ok && local(plan.window.starts_at)).toBe("2026-11-30T06:30");
  });

  it("keeps at least 30 minutes and never flips", () => {
    const end = planDayResize(booking(), "end", 3 * 60);
    expect(end.ok && local(end.window.ends_at)).toBe("2026-11-30T07:30");
    const start = planDayResize(booking(), "start", 20 * 60);
    expect(start.ok && local(start.window.starts_at)).toBe("2026-11-30T15:00");
  });

  it("clamps to 23:59", () => {
    const plan = planDayResize(booking(), "end", 26 * 60);
    expect(plan.ok && local(plan.window.ends_at)).toBe("2026-11-30T23:59");
  });

  it("is unchanged when let go where it started", () => {
    const plan = planDayResize(booking(), "end", 15 * 60 + 33);
    expect(plan.ok && plan.changed).toBe(false);
    expect(plan.ok && plan.window.all_day).toBe(true);
  });

  it("a daily booking's new hours apply to every booked day, keeping its days", () => {
    const daily = booking({ daily: true, ends_at: at("2026-12-02T15:30") });
    const plan = planDayResize(daily, "end", 17 * 60);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.everyDay).toBe(true);
    expect(plan.window.daily).toBe(true);
    const days = scheduleDays(bookingWindow(plan.window));
    expect(days.map((d) => d.dateKey)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(days.map((d) => local(d.endIso)!.slice(11))).toEqual(["17:00", "17:00", "17:00"]);
  });

  it("a span's end moves on its last day", () => {
    const span = booking({ starts_at: at("2026-11-30T20:00"), ends_at: at("2026-12-01T04:00"), all_day: false });
    const plan = planDayResize(span, "end", 6 * 60);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(local(plan.window.starts_at)).toBe("2026-11-30T20:00");
    expect(local(plan.window.ends_at)).toBe("2026-12-01T06:00");
    expect(plan.window.daily).toBe(false);
  });
});
