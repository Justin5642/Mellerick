// Drag a booking's start or end through the hours of the Day timeline (29 Nov
// 2026). Pure — no React, no I/O; tested in tests/unit/day-resize.test.ts.
// Web only: kept out of board-model.ts, whose body is mirrored byte for byte
// on the phone (mobile/lib/boardModel.ts).
//
// Justin: "tap and drag the end of the day schedule so we can adjust the
// timeframe that that job goes for for the day … drag it through the hours of
// the day". Week view's edge drag changes DAYS (planBookingResize); this one
// changes TIMES, by whole 15-minute steps.
//
// What a drag means depends on the booking's shape (lib/scheduling.ts, via
// bookingWindow — the 0071 day rules):
//   - "single" — one block on one day: the start or end time moves.
//   - "daily"  — the same hours on each booked day (booking.daily over several
//     days): the DAILY hours change, so every booked day moves together, and
//     the days are kept. Both handles on every day; the preview says "every day".
//   - "span"   — a continuous window across midnight (an old-style overnight
//     booking): the end handle only on its LAST day moves the end, the start
//     handle only on its FIRST day moves the start.
// Either way: at least 30 minutes long, within 00:00–23:59 of the day dragged.
import { bookingScheduleInput, buildBookingWindow, sameBookingWindow, type BookingWindowColumns } from "@/lib/bookings";
import { validateScheduleInput } from "@/lib/scheduling";
import { dateKeyInBusinessTZ, fromBusinessInputValue, toBusinessInputValue } from "@/lib/date";
import type { BoardBooking, BoardJob, ResizeEdge } from "./board-model";

export const DAY_RESIZE_SNAP_MINUTES = 15;
export const DAY_RESIZE_MIN_MINUTES = 30;
/** 23:59 — the last minute of a day. */
export const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

export type DayResizeShape = "single" | "daily" | "span";

type WindowBooking = Pick<BoardBooking, "starts_at" | "ends_at" | "daily" | "all_day">;

/** Minutes past Melbourne midnight of an instant's own day (wall clock). */
function wallMinutes(iso: string): number {
  const t = toBusinessInputValue(iso).slice(11, 16);
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

/** "07:00" for 420. */
export function hhmm(minutes: number): string {
  const m = Math.max(0, Math.min(LAST_MINUTE_OF_DAY, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "7:00", "2:45" — 12-hour, no am/pm (as the board's clocked-time labels). */
export function clockLabel(minutes: number): string {
  const m = Math.max(0, Math.min(LAST_MINUTE_OF_DAY, Math.round(minutes)));
  const h = Math.floor(m / 60) % 12 || 12;
  return `${h}:${String(m % 60).padStart(2, "0")}`;
}

/** Rounded to the nearest 15 minutes and kept inside the day. */
export function snapMinutes(minutes: number): number {
  const snapped = Math.round(minutes / DAY_RESIZE_SNAP_MINUTES) * DAY_RESIZE_SNAP_MINUTES;
  return Math.max(0, Math.min(LAST_MINUTE_OF_DAY, snapped));
}

export function dayResizeShape(booking: WindowBooking): DayResizeShape {
  if (!booking.ends_at) return "single";
  const sameDay = dateKeyInBusinessTZ(booking.starts_at) === dateKeyInBusinessTZ(booking.ends_at);
  if (booking.daily && !sameDay) return "daily";
  return sameDay ? "single" : "span";
}

/**
 * Why this booking's hours can't be dragged, or null. The board shows no
 * handles then (closed jobs, bookings still saving, start-only placeholders,
 * and a technician's still-running self-started booking — its end is the
 * clock-off's).
 */
export function dayResizeBlockedReason(job: Pick<BoardJob, "status">, booking: BoardBooking): string | null {
  if (job.status === "completed" || job.status === "cancelled") return `This job is ${job.status} — its schedule can't be changed.`;
  if (booking.id.startsWith("pending:") || booking.id.startsWith("legacy:")) return "This booking hasn't finished saving yet.";
  if (booking.running) return "They're still clocked on — this booking ends when they clock off.";
  if (booking.ends_at === null) return "This booking has no end time — set its hours from the job's Schedule dialog first.";
  return null;
}

/** Which handles a block shows on one of its days (1-based dayNumber of dayCount). */
export function dayResizeEdges(booking: WindowBooking, dayNumber: number, dayCount: number): { start: boolean; end: boolean } {
  if (dayResizeShape(booking) !== "span") return { start: true, end: true };
  return { start: dayNumber === 1, end: dayNumber === dayCount };
}

/** Where the grabbed edge is now, in minutes into the day it is drawn on. */
export function dayResizeEdgeMinutes(booking: WindowBooking, edge: ResizeEdge): number {
  return wallMinutes(edge === "start" ? booking.starts_at : booking.ends_at ?? booking.starts_at);
}

export type DayResizePlan =
  | {
      ok: true;
      /** All four window columns, so they always agree. */
      window: BookingWindowColumns;
      startMinutes: number;
      endMinutes: number;
      /** "7:00 – 2:45" */
      label: string;
      /** A daily booking: the new hours apply to every booked day. */
      everyDay: boolean;
      changed: boolean;
    }
  | { ok: false; error: string };

/**
 * Move one edge of a booking to `minutes` into its day (snapped to 15
 * minutes, at least 30 minutes long, inside 00:00–23:59). Dragging an edge
 * past the other stops at the 30-minute minimum rather than flipping it.
 */
export function planDayResize(booking: WindowBooking, edge: ResizeEdge, minutes: number): DayResizePlan {
  if (!booking.ends_at) return { ok: false, error: "This booking has no end time." };
  const target = snapMinutes(minutes);
  const shape = dayResizeShape(booking);

  if (shape === "span") {
    let startMs = Date.parse(booking.starts_at);
    let endMs = Date.parse(booking.ends_at);
    const min = DAY_RESIZE_MIN_MINUTES * 60_000;
    if (edge === "end") {
      endMs = Date.parse(fromBusinessInputValue(`${dateKeyInBusinessTZ(booking.ends_at)}T${hhmm(target)}`));
      if (endMs - startMs < min) endMs = startMs + min;
    } else {
      startMs = Date.parse(fromBusinessInputValue(`${dateKeyInBusinessTZ(booking.starts_at)}T${hhmm(target)}`));
      if (endMs - startMs < min) startMs = endMs - min;
    }
    const window: BookingWindowColumns = {
      starts_at: new Date(startMs).toISOString(),
      ends_at: new Date(endMs).toISOString(),
      daily: false,
      all_day: false,
    };
    const changed = Date.parse(window.starts_at) !== Date.parse(booking.starts_at) || Date.parse(window.ends_at!) !== Date.parse(booking.ends_at);
    const s = wallMinutes(window.starts_at);
    const e = wallMinutes(window.ends_at!);
    return { ok: true, window: changed ? window : { ...window, all_day: booking.all_day }, startMinutes: s, endMinutes: e, label: `${clockLabel(s)} – ${clockLabel(e)}`, everyDay: false, changed };
  }

  const input = bookingScheduleInput(booking);
  let start = wallMinutes(booking.starts_at);
  let end = wallMinutes(booking.ends_at);
  if (edge === "end") end = Math.max(target, start + DAY_RESIZE_MIN_MINUTES);
  else start = Math.min(target, end - DAY_RESIZE_MIN_MINUTES);
  if (end > LAST_MINUTE_OF_DAY) end = LAST_MINUTE_OF_DAY;
  if (start < 0) start = 0;
  const next = { ...input, startTime: hhmm(start), endTime: hhmm(end), allDay: false };
  const error = validateScheduleInput(next);
  if (error) return { ok: false, error };
  const built = buildBookingWindow(next);
  // A daily booking keeps its flag even when it has one booked day left in its
  // shape; "All day" no longer holds once the hours move.
  const unchangedTimes = sameBookingWindow({ ...built, daily: booking.daily, all_day: booking.all_day }, booking);
  const window: BookingWindowColumns = unchangedTimes ? { ...built, daily: booking.daily, all_day: booking.all_day } : { ...built, daily: shape === "daily" ? true : built.daily, all_day: false };
  return {
    ok: true,
    window,
    startMinutes: start,
    endMinutes: end,
    label: `${clockLabel(start)} – ${clockLabel(end)}`,
    everyDay: shape === "daily",
    changed: !unchangedTimes,
  };
}
