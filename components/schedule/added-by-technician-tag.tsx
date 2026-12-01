import { ADDED_BY_TECHNICIAN } from "@/lib/self-start-booking";

// The "Added by technician" tag on a board card (Justin, 25 Nov 2026): a
// technician started work on the job themselves (migration 0118). While they
// are still clocked on the booking has no end yet, and the board draws it
// running ("· on now"). Its own file so the board's card markup only gains
// one element. `inline` = a span at the front of the card's title line
// (1 Dec 2026: a line of its own was cut off at the card's bottom edge).
export function AddedByTechnicianTag({
  booking,
  className,
  inline,
}: {
  booking: { added_by_technician?: boolean; running?: boolean };
  className?: string;
  inline?: boolean;
}) {
  if (!booking.added_by_technician) return null;
  const title = booking.running ? `${ADDED_BY_TECHNICIAN} — still clocked on` : ADDED_BY_TECHNICIAN;
  const text = `${ADDED_BY_TECHNICIAN}${booking.running ? " · on now" : ""}`;
  if (inline) {
    return (
      <span className="font-extrabold text-emerald-700" title={title}>
        {text} ·{" "}
      </span>
    );
  }
  return (
    <p className={`font-semibold text-emerald-700 truncate ${className ?? "text-[10px]"}`} title={title}>
      {text}
    </p>
  );
}
