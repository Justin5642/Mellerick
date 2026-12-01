// "N bookings not attended" filtered by person, to send to them (Justin, 1 Dec
// 2026: "Can the 'bookings not attended' have a filter by person function so
// I can send pics of all outstanding jobs to that person?"). Pure, no I/O —
// components/schedule/not-attended-summary.tsx draws the list, the copy text
// and the print view from these.
//
// No money anywhere: names, job numbers, titles, addresses, cost centre names
// and days only.
import { formatDateKeyRange } from "./schedule-form";

export type NotAttendedRow = {
  bookingId: string;
  jobId: string;
  jobNumber: number;
  title: string;
  staffId: string;
  staffName: string;
  dayKeys: string[];
  /** "12 Smith St, Templestowe" — the job site; null when it has none. */
  address: string | null;
  /** The booking's cost centre (PO line) name; null when untagged. */
  costCentre: string | null;
};

export type NotAttendedPerson = { staffId: string; name: string; count: number };

/** Everyone with a not-attended booking, A–Z, with how many. */
export function notAttendedPeople(rows: readonly NotAttendedRow[]): NotAttendedPerson[] {
  const by = new Map<string, NotAttendedPerson>();
  for (const r of rows) {
    const p = by.get(r.staffId);
    if (p) p.count += 1;
    else by.set(r.staffId, { staffId: r.staffId, name: r.staffName, count: 1 });
  }
  return Array.from(by.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/** One person's rows (all rows for null), oldest day first — the order to work through them. */
export function rowsForPerson(rows: readonly NotAttendedRow[], staffId: string | null): NotAttendedRow[] {
  return rows
    .filter((r) => staffId == null || r.staffId === staffId)
    .slice()
    .sort((a, b) => (a.dayKeys[0] ?? "").localeCompare(b.dayKeys[0] ?? "") || a.jobNumber - b.jobNumber);
}

/** "Mon 24 Nov" or "Mon 24 – Wed 26 Nov". */
export function notAttendedDays(r: Pick<NotAttendedRow, "dayKeys">): string {
  if (r.dayKeys.length === 0) return "";
  return formatDateKeyRange(r.dayKeys[0], r.dayKeys[r.dayKeys.length - 1]);
}

/** "Mon 24 Nov — #2594 Templestowe, 12 Smith St, Templestowe — Sewer". */
export function notAttendedLine(r: NotAttendedRow): string {
  const job = [`#${r.jobNumber} ${r.title}`.trim(), r.address].filter(Boolean).join(", ");
  return [notAttendedDays(r), job, r.costCentre].filter(Boolean).join(" — ");
}

/** The heading: "Bookings not attended — Dave Smith" (or with no name for everyone). */
export function notAttendedTitle(name: string | null): string {
  return name ? `Bookings not attended — ${name}` : "Bookings not attended";
}

/**
 * The plain text to paste into a message. One person: their bookings as
 * bullets. Everyone: grouped under each person's name.
 */
export function notAttendedText(rows: readonly NotAttendedRow[], staffId: string | null): string {
  const list = rowsForPerson(rows, staffId);
  if (staffId != null) {
    const name = list[0]?.staffName ?? null;
    return [notAttendedTitle(name), ...list.map((r) => `• ${notAttendedLine(r)}`)].join("\n");
  }
  const out = [notAttendedTitle(null)];
  for (const p of notAttendedPeople(list)) {
    out.push("", p.name);
    for (const r of list) if (r.staffId === p.staffId) out.push(`• ${notAttendedLine(r)}`);
  }
  return out.join("\n");
}

/** "12 Smith St, Templestowe" from a site; null when it has no street or suburb. */
export function shortSiteAddress(site: { address_line1?: string | null; suburb?: string | null } | null | undefined): string | null {
  const parts = [site?.address_line1?.trim(), site?.suburb?.trim()].filter((x): x is string => !!x);
  return parts.length > 0 ? parts.join(", ") : null;
}
