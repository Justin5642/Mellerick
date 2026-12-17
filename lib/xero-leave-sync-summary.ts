// What the Schedule page's "Sync leave from Xero" button says afterwards.
// Kept apart from lib/xero-leave-sync.ts, which pulls in server-only code.

export interface LeaveSyncCounts {
  people: number;
  added: number;
  updated: number;
  removed: number;
  /** Unpaid leave left out because 0141 (a draft, not applied yet) isn't in. */
  skippedUnpaid: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the Sync button tells the office after a sync. */
export function leaveSyncSummary(r: LeaveSyncCounts): { message: string; warning: string | null } {
  const parts: string[] = [];
  if (r.added) parts.push(`${r.added} added`);
  if (r.updated) parts.push(`${r.updated} updated`);
  if (r.removed) parts.push(`${r.removed} removed`);
  const message = parts.length
    ? `Leave from Xero: ${parts.join(", ")} (${plural(r.people, "person", "people")} matched).`
    : `Leave is up to date with Xero (${plural(r.people, "person", "people")} matched).`;
  const warning = r.skippedUnpaid
    ? `${plural(r.skippedUnpaid, "unpaid leave entry", "unpaid leave entries")} (e.g. Leave Without Pay) couldn't be added yet — the database needs migration 0141 first.`
    : null;
  return { message, warning };
}
