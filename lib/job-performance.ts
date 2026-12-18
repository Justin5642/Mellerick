// Quoted hours against actual hours, per job and per person (overhead
// calculator, build step 5). Pure math — the page at
// /dashboard/overhead/jobs reads the rows and hands them here.
//
// Quoted hours, first that has any:
//   1. accepted quotes on the job: quantity of their hourly lines
//      (pricing_items.pricing_type = 'hourly')
//   2. the builder's PO: purchase_orders.total_hours, else the sum of its
//      cost centres' allocated_hours
//   3. jobs.estimated_hours (the office's own estimate, 0067)
// Actual hours = work time on the job. Travel is left out (as on the hours
// scoreboard), and so is variation time (0120, a draft, not applied yet):
// a variation is priced on its own, so it is reported beside the job, not
// counted against the quote.
//
// Per person: nobody is quoted individually, so each person's share of a
// job's quoted hours is pro rata to the hours they put in. Their variance is
// then their share of the job's over- or under-run.

export type QuotedSource = "quote" | "po" | "estimate";

export interface PerfJob {
  id: string;
  job_number: number | null;
  title: string | null;
  status: string | null;
  customer: string | null;
  estimated_hours: number | null;
}

export interface PerfQuoteLine {
  job_id: string;
  status: string;
  quantity: number | null;
  pricing_type: string | null;
}

export interface PerfPo {
  job_id: string;
  total_hours: number | null;
  allocated_hours: number[]; // its cost centres'
}

export interface PerfTime {
  job_id: string;
  staff_id: string;
  hours: number | null;
  entry_type: string | null;
  variation_id?: string | null;
  clock_in: string | null;
}

export interface JobPerformance {
  job: PerfJob;
  quotedHours: number;
  source: QuotedSource;
  actualHours: number;
  variationHours: number;
  varianceHours: number; // actual − quoted (positive = over)
  variancePct: number | null;
  lastWorked: string | null;
  byPerson: { staff_id: string; hours: number }[];
  /** Over-run hours × loaded cost per hour in force when the job was last worked (null if not over or no rate). */
  overrunCost: number | null;
}

export interface PersonPerformance {
  staff_id: string;
  jobs: number;
  actualHours: number;
  quotedShare: number;
  varianceHours: number;
  overJobs: number;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function quotedHoursFor(
  job: PerfJob,
  quoteLines: PerfQuoteLine[],
  pos: PerfPo[]
): { hours: number; source: QuotedSource } | null {
  const fromQuote = quoteLines
    .filter((l) => l.job_id === job.id && l.status === "accepted" && l.pricing_type === "hourly")
    .reduce((s, l) => s + num(l.quantity), 0);
  if (fromQuote > 0) return { hours: fromQuote, source: "quote" };
  const fromPo = pos
    .filter((p) => p.job_id === job.id)
    .reduce((s, p) => s + (num(p.total_hours) > 0 ? num(p.total_hours) : p.allocated_hours.reduce((a, h) => a + num(h), 0)), 0);
  if (fromPo > 0) return { hours: fromPo, source: "po" };
  if (num(job.estimated_hours) > 0) return { hours: num(job.estimated_hours), source: "estimate" };
  return null;
}

/**
 * One row per job that has quoted hours AND time logged. `loadedRateAt`
 * gives the average loaded cost per hour in force at a date (from the rate
 * snapshots), or null.
 */
export function computeJobPerformance(
  jobs: PerfJob[],
  quoteLines: PerfQuoteLine[],
  pos: PerfPo[],
  time: PerfTime[],
  loadedRateAt: (date: string) => number | null = () => null
): JobPerformance[] {
  const timeByJob = new Map<string, PerfTime[]>();
  for (const t of time) {
    if (t.entry_type === "travel") continue;
    const list = timeByJob.get(t.job_id) ?? [];
    list.push(t);
    timeByJob.set(t.job_id, list);
  }
  const quoteByJob = groupBy(quoteLines, (l) => l.job_id);
  const poByJob = groupBy(pos, (p) => p.job_id);

  const out: JobPerformance[] = [];
  for (const job of jobs) {
    const entries = timeByJob.get(job.id);
    if (!entries?.length) continue;
    const quoted = quotedHoursFor(job, quoteByJob.get(job.id) ?? [], poByJob.get(job.id) ?? []);
    if (!quoted) continue;
    const byStaff = new Map<string, number>();
    let actual = 0;
    let variationHours = 0;
    let lastWorked: string | null = null;
    for (const e of entries) {
      const h = num(e.hours);
      if (e.clock_in && (!lastWorked || e.clock_in > lastWorked)) lastWorked = e.clock_in;
      if (e.variation_id) {
        variationHours += h;
        continue;
      }
      actual += h;
      byStaff.set(e.staff_id, (byStaff.get(e.staff_id) ?? 0) + h);
    }
    const variance = actual - quoted.hours;
    const rate = variance > 0 && lastWorked ? loadedRateAt(lastWorked) : null;
    out.push({
      job,
      quotedHours: quoted.hours,
      source: quoted.source,
      actualHours: actual,
      variationHours,
      varianceHours: variance,
      variancePct: quoted.hours > 0 ? (variance / quoted.hours) * 100 : null,
      lastWorked,
      byPerson: [...byStaff.entries()].map(([staff_id, hours]) => ({ staff_id, hours })).sort((a, b) => b.hours - a.hours),
      overrunCost: rate !== null ? variance * rate : null,
    });
  }
  // Worst over-run first.
  return out.sort((a, b) => (b.variancePct ?? 0) - (a.variancePct ?? 0));
}

export function computePersonPerformance(rows: JobPerformance[]): PersonPerformance[] {
  const acc = new Map<string, PersonPerformance>();
  for (const r of rows) {
    if (r.actualHours <= 0) continue;
    for (const p of r.byPerson) {
      const share = r.quotedHours * (p.hours / r.actualHours);
      const a = acc.get(p.staff_id) ?? { staff_id: p.staff_id, jobs: 0, actualHours: 0, quotedShare: 0, varianceHours: 0, overJobs: 0 };
      a.jobs += 1;
      a.actualHours += p.hours;
      a.quotedShare += share;
      a.varianceHours += p.hours - share;
      if (r.varianceHours > 0) a.overJobs += 1;
      acc.set(p.staff_id, a);
    }
  }
  return [...acc.values()].sort((a, b) => b.varianceHours - a.varianceHours);
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k) ?? [];
    list.push(r);
    m.set(k, list);
  }
  return m;
}
