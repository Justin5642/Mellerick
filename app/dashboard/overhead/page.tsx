export const dynamic = "force-dynamic";

import Link from "next/link";
import { AlertTriangle, TrendingDown, Clock, CheckCircle2 } from "lucide-react";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { loadJobPerformance, averageLoadedRate } from "@/lib/job-performance-data";
import { personWarnings, snapshotOf } from "@/lib/overhead";
import { Card, CardContent } from "@/components/ui/card";
import { CostModelUnavailable, EstimateBadge } from "@/components/overhead/not-ready";
import { hours, money, pct, rate } from "@/components/overhead/format";

// The overhead calculator's dashboard: the headline rates, then the weakest
// results made obvious — negative margin per hour, billable ratio under
// target, jobs that ran over their quoted hours.

export default async function OverheadOverviewPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const db = await createClient();
  const res = await loadCostModel(db);
  if (!res.ready) return <CostModelUnavailable result={res} />;
  const { model } = res;

  let overJobs: Awaited<ReturnType<typeof loadJobPerformance>> = [];
  let jobsError = false;
  try {
    overJobs = (await loadJobPerformance(db, averageLoadedRate(snapshotOf(model)))).filter((j) => j.varianceHours > 0);
  } catch (err) {
    console.error("overhead overview: job performance failed:", err instanceof Error ? err.message : err);
    jobsError = true;
  }

  const warnings = personWarnings(model.sheets, model.settings);
  const money_ = warnings.filter((w) => w.kind !== "low_billable_ratio");
  const ratio = warnings.filter((w) => w.kind === "low_billable_ratio");
  const billable = model.sheets.filter((s) => s.billable);
  const avgLoaded = averageLoadedRate(snapshotOf(model));
  const empty = model.overheadTotal === 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Annual overhead" value={money(model.overheadTotal)} hint={`${model.items.filter((i) => i.active).length} active lines`} />
        <Stat
          label="Productive hours a year"
          value={hours(model.productiveHoursTotal)}
          hint={`${billable.length} billable staff`}
          estimate={model.estimated}
        />
        <Stat label="Overhead rate" value={model.overheadRate === null ? "—" : `${rate(model.overheadRate)}/h`} hint="Added to every productive hour" estimate={model.estimated} />
        <Stat label="Average loaded cost" value={avgLoaded === null ? "—" : `${rate(avgLoaded)}/h`} hint="Break-even, weighted by hours" estimate={model.estimated} />
      </div>

      {empty && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800">
          Start by entering each overhead expense on{" "}
          <Link href="/dashboard/overhead/items" className="font-medium underline">Overhead lines</Link>, then check each
          person&apos;s{" "}
          <Link href="/dashboard/overhead/employees" className="font-medium underline">cost sheet</Link>.
        </div>
      )}
      {model.estimated && (
        <p className="text-xs text-amber-700">
          <EstimateBadge /> Timesheets don&apos;t cover 12 months yet, so productive hours are paid hours ×{" "}
          {pct(model.settings.default_billable_ratio)} (Settings) unless overridden per person.
        </p>
      )}
      {res.staffWithoutSheet.some((s) => s.role === "technician") && (
        <p className="text-xs text-slate-500">
          No cost sheet yet: {res.staffWithoutSheet.filter((s) => s.role === "technician").map((s) => s.name).join(", ")} — their hours aren&apos;t in the overhead rate.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <WarningCard
          icon={<TrendingDown className="w-4 h-4 text-red-600" />}
          title="Margin per hour"
          empty="Everyone earns above the margin floor."
          href="/dashboard/overhead/margins"
          items={money_.map((w) => ({ key: w.staff_id + w.kind, name: w.name, detail: w.detail, bad: w.kind === "negative_margin" }))}
        />
        <WarningCard
          icon={<Clock className="w-4 h-4 text-amber-600" />}
          title={`Billable ratio under ${pct(model.settings.target_billable_ratio)}`}
          empty={model.estimated ? "Not judged until 12 months of timesheets exist." : "Everyone is at or above target."}
          href="/dashboard/overhead/margins"
          items={ratio.map((w) => ({ key: w.staff_id, name: w.name, detail: w.detail, bad: false }))}
        />
        <WarningCard
          icon={<AlertTriangle className="w-4 h-4 text-red-600" />}
          title="Jobs over quoted hours (12 months)"
          empty={jobsError ? "Couldn't read job hours. Refresh to try again." : "No job has run over its quoted hours."}
          href="/dashboard/overhead/jobs"
          items={overJobs.slice(0, 6).map((j) => ({
            key: j.job.id,
            name: `#${j.job.job_number ?? "?"} ${j.job.title ?? ""}`.trim(),
            detail: `+${j.varianceHours.toFixed(1)} h (${pct(j.variancePct)})${j.overrunCost !== null ? ` ≈ ${money(j.overrunCost)}` : ""}`,
            bad: true,
          }))}
          more={overJobs.length > 6 ? `${overJobs.length - 6} more` : undefined}
        />
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr className="text-right">
                <th className="text-left font-medium px-4 py-2">Overhead by category</th>
                <th className="font-medium px-4 py-2">Annual</th>
                <th className="font-medium px-4 py-2">Share</th>
                <th className="font-medium px-4 py-2">Per productive hour</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {model.categories.map((c) => (
                <tr key={c.category} className="text-right">
                  <td className="text-left px-4 py-2 text-slate-800">{c.category}</td>
                  <td className="px-4 py-2">{money(c.total)}</td>
                  <td className="px-4 py-2 text-slate-500">{pct(c.share)}</td>
                  <td className="px-4 py-2">{rate(c.perHour)}</td>
                </tr>
              ))}
              <tr className="text-right font-semibold bg-slate-50">
                <td className="text-left px-4 py-2">Total</td>
                <td className="px-4 py-2">{money(model.overheadTotal)}</td>
                <td className="px-4 py-2 text-slate-500">{model.overheadTotal > 0 ? "100%" : "—"}</td>
                <td className="px-4 py-2">{rate(model.overheadRate)}</td>
              </tr>
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint, estimate }: { label: string; value: string; hint: string; estimate?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-slate-500 text-xs mb-1">{label}{estimate && <EstimateBadge />}</div>
        <p className="text-xl font-bold text-slate-900">{value}</p>
        <p className="text-xs text-slate-400 mt-0.5">{hint}</p>
      </CardContent>
    </Card>
  );
}

function WarningCard({
  icon,
  title,
  items,
  empty,
  href,
  more,
}: {
  icon: React.ReactNode;
  title: string;
  items: { key: string; name: string; detail: string; bad: boolean }[];
  empty: string;
  href: string;
  more?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">{icon}{title}</div>
        {items.length === 0 ? (
          <p className="flex items-center gap-1.5 text-xs text-green-700"><CheckCircle2 className="w-3.5 h-3.5" />{empty}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {items.map((i) => (
              <li key={i.key} className="flex justify-between gap-2">
                <span className="truncate text-slate-700">{i.name}</span>
                <span className={`shrink-0 text-xs ${i.bad ? "text-red-600 font-medium" : "text-amber-700"}`}>{i.detail}</span>
              </li>
            ))}
          </ul>
        )}
        <Link href={href} prefetch={false} className="block text-xs text-blue-600 hover:underline">
          {more ? `${more} — see all` : "See details"}
        </Link>
      </CardContent>
    </Card>
  );
}
