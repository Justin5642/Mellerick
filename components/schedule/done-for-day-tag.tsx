import { DONE_FOR_DAY } from "@/lib/booking-done-for-day";
import { formatDateKeyRange } from "@/lib/schedule-form";
import { cn } from "@/lib/utils";

// "✓ Done for the day" in the schedule's List tab (Justin, 1 Dec 2026): the
// booking's technician pressed "Finish for today" (or signed a stage off) on
// that job on one of its booked days — lib/booking-done-for-day.ts.
// Office/admin only (the page sets done_days only for them). Green, like
// "✓ Completed", but worded for the day, not the job. The board's cards put
// the same words at the front of their title line (team-schedule-view.tsx).
export function DoneForDayTag({
  booking,
  todayKey,
  who,
  className,
}: {
  booking: { done_days?: readonly string[] | null };
  /** Today, Melbourne: today's done day reads without its date. */
  todayKey: string;
  /** Whose booking ("· Iggy Petrovic"). */
  who?: string | null;
  className?: string;
}) {
  const days = booking.done_days ?? [];
  if (days.length === 0) return null;
  const latest = days[days.length - 1];
  const when = latest === todayKey ? " today" : ` ${formatDateKeyRange(latest, latest)}`;
  return (
    <p className={cn("truncate font-semibold text-emerald-700", className ?? "text-[10px]")} title={`${DONE_FOR_DAY}${when}`} data-done-for-day={latest}>
      ✓ {DONE_FOR_DAY}
      {when}
      {who ? ` · ${who}` : ""}
    </p>
  );
}
