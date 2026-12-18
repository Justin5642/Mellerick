// Hours lines on an invoice (0098): built on the web by "Apply hourly rate"
// from the job's time entries, marked invoice_items.source = 'hours', and the
// time entries are then linked to the invoice as billed.
//
// Removing one must also un-bill its entries (apply_invoice_hours with no
// lines). The web edit page does that; the phone's offline outbox has no way
// to, so a removed hours line would leave its hours marked billed but never
// charged. The phone keeps hours lines (their name, qty and rate can still be
// edited) and sends the removal to the web instead.

export const HOURS_LINE_REMOVED_MESSAGE =
  "This invoice has hours lines from the job's time entries. Remove those on the web (Edit invoice), so the hours are un-billed too. You can still change their name, hours and rate here.";

/** True when fewer hours lines are being saved than the invoice had. */
export function hoursLinesRemoved(
  before: readonly { source?: string | null }[],
  after: readonly { source?: string | null }[]
): boolean {
  const count = (xs: readonly { source?: string | null }[]) => xs.filter((x) => x.source === "hours").length;
  return count(after) < count(before);
}
