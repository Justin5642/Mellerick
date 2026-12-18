export const dynamic = "force-dynamic";

import Link from "next/link";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { rankByMargin } from "@/lib/overhead";
import { Card, CardContent } from "@/components/ui/card";
import { CostModelUnavailable, EstimateBadge } from "@/components/overhead/not-ready";
import { hours, money, pct, rate } from "@/components/overhead/format";

// Margin by person (build step 4): loaded cost against what each hour earns
// (the person's sell rate, else the company rate), ranked worst first, with
// billable ratio. Negative margins, margins under the floor and ratios under
// target are picked out.

export default async function MarginByPersonPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const res = await loadCostModel(await createClient());
  if (!res.ready) return <CostModelUnavailable result={res} />;
  const { model } = res;
  const rows = rankByMargin(model.sheets);
  const floor = model.settings.margin_floor_pct;
  const target = model.settings.target_billable_ratio;
  const totalMargin = rows.reduce((s, r) => s + (r.annualMargin ?? 0), 0);

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        {rows.length} billable {rows.length === 1 ? "person" : "people"} · margin above break-even{" "}
        <span className={`font-semibold ${totalMargin < 0 ? "text-red-600" : "text-slate-900"}`}>{money(totalMargin)}</span> a year at
        current rates · floor {pct(floor)} · billable target {pct(target)}
      </p>
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {rows.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-10">
              No billable staff have a cost sheet yet. Add them on{" "}
              <Link href="/dashboard/overhead/employees" className="underline">Employee cost sheets</Link>.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr className="text-right">
                  <th className="text-left font-medium px-4 py-2">Person</th>
                  <th className="font-medium px-4 py-2">Loaded cost /h</th>
                  <th className="font-medium px-4 py-2">Earns /h</th>
                  <th className="font-medium px-4 py-2">Margin /h</th>
                  <th className="font-medium px-4 py-2">Margin %</th>
                  <th className="font-medium px-4 py-2">Productive hours</th>
                  <th className="font-medium px-4 py-2">Billable ratio</th>
                  <th className="font-medium px-4 py-2">Margin a year</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const negative = r.marginPerHour !== null && r.marginPerHour < 0;
                  const underFloor = !negative && r.marginPct !== null && r.marginPct < floor;
                  const ratio = r.productiveBasis === "estimate" ? null : r.billableRatio;
                  const lowRatio = ratio !== null && ratio < target;
                  return (
                    <tr key={r.staff_id} className={`text-right ${negative ? "bg-red-50" : ""}`}>
                      <td className="text-left px-4 py-2 font-medium text-slate-800">
                        {r.name}
                        {r.trade_level === "apprentice" && <span className="ml-1 text-xs font-normal text-slate-400">apprentice</span>}
                      </td>
                      <td className="px-4 py-2">{rate(r.loadedCostPerHour)}</td>
                      <td className="px-4 py-2">
                        {rate(r.sellRate)}
                        {r.sellRateIsCompany && <span className="block text-[10px] text-slate-400">company rate</span>}
                      </td>
                      <td className={`px-4 py-2 font-semibold ${negative ? "text-red-600" : underFloor ? "text-amber-700" : "text-green-700"}`}>{rate(r.marginPerHour)}</td>
                      <td className={`px-4 py-2 ${negative ? "text-red-600" : underFloor ? "text-amber-700" : ""}`}>{pct(r.marginPct)}</td>
                      <td className="px-4 py-2">
                        {hours(r.productiveHours)}
                        {r.productiveBasis === "estimate" && <EstimateBadge />}
                        {r.productiveBasis === "override" && <span className="block text-[10px] text-slate-400">override</span>}
                      </td>
                      <td className={`px-4 py-2 ${lowRatio ? "text-amber-700 font-medium" : ""}`}>
                        {pct(r.billableRatio)}
                        {r.productiveBasis === "estimate" && r.measuredRatio !== null && (
                          <span className="block text-[10px] text-slate-400">timesheets so far {pct(r.measuredRatio)}</span>
                        )}
                      </td>
                      <td className={`px-4 py-2 ${r.annualMargin !== null && r.annualMargin < 0 ? "text-red-600" : ""}`}>{money(r.annualMargin)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-slate-500">
        &ldquo;Earns /h&rdquo; is the sell rate set on each cost sheet (blank uses the company rate). Billable ratio is productive
        hours ÷ paid hours. While hours are an estimate nobody is flagged on it; &ldquo;timesheets so far&rdquo; shows what has been
        booked to jobs, which is only meaningful once all job time is clocked in the app.
      </p>
    </div>
  );
}
