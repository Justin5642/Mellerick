// Putting logged time against the right PO / cost centre (Justin, 2 Dec 2026):
// "has multiple purchase orders or cost centres across the job, we need to
// allocate it to the correct purchase order or cost centre". Pure rules.

import { NO_COST_CENTRE, type HoursGroup } from "@/lib/approved-hours";
import { poLineLabel } from "@/lib/invoice-hours";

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

/**
 * Labels for the Time tab's PO / cost centre picker: "PO 2542-1 · Sewer".
 * When two lines would read the same (the same name on the same PO), the
 * line's code is added, else a number, so each can be told apart.
 */
export function timeLineLabels(
  lines: Array<{ id: string; name: string | null; code?: string | null; po_number?: string | null }>
): Map<string, string> {
  const base = lines.map((l) => poLineLabel(l.po_number, l.name));
  const count = new Map<string, number>();
  for (const b of base) count.set(b, (count.get(b) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  lines.forEach((l, i) => {
    const b = base[i];
    if ((count.get(b) ?? 0) < 2) {
      out.set(l.id, b);
      return;
    }
    const n = (seen.get(b) ?? 0) + 1;
    seen.set(b, n);
    const code = String(l.code ?? "").trim();
    out.set(l.id, code ? `${b} (${code})` : `${b} (${n})`);
  });
  return out;
}
