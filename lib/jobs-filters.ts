// Jobs list filters, kept in the URL so a view can be refreshed or shared
// (second UX review, Dec 2026): ?q=&status=&priority=&tech=&from=&to=.
//
// Plain module (no React) — the server page parses the URL for its first page
// and the client component writes it back. Technician and dates are office /
// admin only, like the dates on the list itself (Justin, 16 Nov 2026):
// parseJobFilters drops them for anyone else, whatever the URL says.

import { JOB_PRIORITIES, JOB_STATUSES } from "@/lib/jobs-list";
import { businessDayRange } from "@/lib/scheduling";

export type JobFilters = {
  q: string;
  status: string;
  priority: string;
  tech: string;
  from: string;
  to: string;
};

export const EMPTY_JOB_FILTERS: JobFilters = { q: "", status: "", priority: "", tech: "", from: "", to: "" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function read(src: ParamSource, key: string): string {
  if (src instanceof URLSearchParams) return src.get(key) ?? "";
  const v = src[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

/** The URL's filters, each checked; anything unknown or malformed is dropped. */
export function parseJobFilters(src: ParamSource, { office }: { office: boolean }): JobFilters {
  const status = read(src, "status");
  const priority = read(src, "priority");
  const tech = read(src, "tech");
  const from = read(src, "from");
  const to = read(src, "to");
  return {
    q: read(src, "q").slice(0, 100),
    status: (JOB_STATUSES as readonly string[]).includes(status) ? status : "",
    priority: (JOB_PRIORITIES as readonly string[]).includes(priority) ? priority : "",
    tech: office && UUID.test(tech) ? tech : "",
    from: office && DATE_KEY.test(from) ? from : "",
    to: office && DATE_KEY.test(to) ? to : "",
  };
}

/** "?status=on_hold&tech=…" — empty filters left out; "" when there are none. */
export function jobFiltersQuery(f: JobFilters): string {
  const p = new URLSearchParams();
  for (const key of ["q", "status", "priority", "tech", "from", "to"] as const) {
    const v = f[key].trim();
    if (v) p.set(key, v);
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Any filter besides the search box. */
export function hasPickedFilters(f: JobFilters): boolean {
  return !!(f.status || f.priority || f.tech || f.from || f.to);
}

/**
 * The scheduled_start bounds for the date range, Melbourne days, inclusive of
 * `to`. Swapped if entered backwards; either end may be open.
 */
export function scheduledRange(f: Pick<JobFilters, "from" | "to">): { gte: string | null; lt: string | null } {
  let { from, to } = f;
  if (from && to && from > to) [from, to] = [to, from];
  return {
    gte: from ? businessDayRange(from).dayStartIso : null,
    lt: to ? businessDayRange(to).dayEndIso : null,
  };
}

/** The crew with one more technician (no duplicate). */
export function crewWith(current: readonly string[], staffId: string): string[] {
  return current.includes(staffId) ? [...current] : [...current, staffId];
}

// ---------------------------------------------------------------- CSV export

export type JobCsvRow = {
  job_number: number | null;
  title: string | null;
  status: string | null;
  priority: string | null;
  scheduled_start?: string | null;
  customers?: { name: string | null } | null;
};

function csvCell(v: string): string {
  // Quote anything with a comma, quote or newline; neutralise a leading
  // = + - @ so a spreadsheet never runs a cell as a formula.
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The selected jobs as CSV (no money — the list carries none). */
export function jobsCsv(rows: readonly JobCsvRow[], formatDate: (iso: string) => string, withDates: boolean): string {
  const head = ["Job", "Title", "Customer", "Status", "Priority", ...(withDates ? ["Scheduled"] : [])];
  const lines = rows.map((r) =>
    [
      r.job_number != null ? `#${r.job_number}` : "",
      r.title ?? "",
      r.customers?.name ?? "",
      (r.status ?? "").replace(/_/g, " "),
      r.priority ?? "",
      ...(withDates ? [r.scheduled_start ? formatDate(r.scheduled_start) : ""] : []),
    ]
      .map(csvCell)
      .join(",")
  );
  return [head.join(","), ...lines].join("\r\n");
}
