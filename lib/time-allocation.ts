// Putting logged time against the right PO / cost centre (Justin, 2 Dec 2026):
// "has multiple purchase orders or cost centres across the job, we need to
// allocate it to the correct purchase order or cost centre". Pure rules.

import { NO_COST_CENTRE, type HoursGroup } from "@/lib/approved-hours";

/** Hours in the groups that sit on no cost centre. */
export function unallocatedHours(groups: Pick<HoursGroup, "costCentreKey" | "hours">[]): number {
  return groups.filter((g) => g.costCentreKey === NO_COST_CENTRE).reduce((sum, g) => sum + g.hours, 0);
}

/**
 * Whether a work entry with no cost centre should be flagged on the Time tab:
 * the job has lines on more than one PO, so nobody can tell which PO it is for.
 */
export function needsAllocation(
  entry: { cost_center_id: string | null; entry_type?: string | null },
  lines: Array<{ po_number?: string | null }>
): boolean {
  if (entry.cost_center_id || entry.entry_type === "travel") return false;
  const pos = new Set(lines.map((l) => String(l.po_number ?? "").trim()));
  return pos.size > 1;
}
