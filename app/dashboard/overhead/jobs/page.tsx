export const dynamic = "force-dynamic";

import Link from "next/link";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { averageLoadedRate, loadJobPerformance } from "@/lib/job-performance-data";
import { computePersonPerformance, type QuotedSource } from "@/lib/job-performance";
import { snapshotOf } from "@/lib/overhead";
import { Card, CardContent } from "@/components/ui/card";
import { CostModelUnavailable } from "@/components/overhead/not-ready";
import { money, pct } from "@/components/overhead/format";

// Job performance (build step 5): quoted hours against actual hours per job
// and per person, with variance. Over-runs are costed at the average loaded
// cost in force when the job was last worked (rate snapshots).

const SOURCE_LABEL: Record<QuotedSource, string> = { quote: "Quote", po: "Builder PO", estimate: "Estimate" };
const h = (n: number) => `${n.toLocaleString("en-AU", { maximumFractionDigits: 1 })} h`;

export default async function JobPerformancePage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const db = await createClient();
  const res = await loadCostModel(db);
  if (!res.ready) return <CostModelUnavailable result={res} />;

  let rows: Awaited<ReturnType<typeof loadJobPerformance>> = [];
  let loadError = false;
  try {
    rows = await loadJobPerformance(db, averageLoadedRate(snapshotOf(res.model)));
  } catch (err) {
    console.error("job performance load failed:", err instanceof Error ? err.message : err);
    loadError = true;
  }
  const people = computePersonPerformance(rows);
  const name = (id: string) => res.names.get(id) ?? "Unknown";
  const over = rows.filter((r) => r.varianceHours > 0);
  const overCost = over.reduce((s, r) => s + (r.overrunCost ?? 0), 0);

  if (loadError) return <p className="text-sm text-red-600">Couldn&apos;t load job hours. Refresh to try again.</p>;

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        {rows.length} job{rows.length === 1 ? "" : "s"} with quoted hours and time logged in the last 12 months ·{" "}
        <span className={over.length ? "text-red-600 font-medium" : ""}>{over.length} over</span>
        {overCost > 0 && <> · over-runs cost about <span className="font-semibold text-red-600">{money(overCost)}</span></>}
      </p>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {rows.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-10">
              No job has both quoted hours (an accepted quote&apos;s hourly lines, the builder&apos;s PO hours, or an estimate) and time logged.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr className="text-right">
                  <th className="text-left font-medium px-4 py-2">Job</th>
                  <th className="text-left font-medium px-4 py-2">Quoted from</th>
                  <th className="font-medium px-4 py-2">Quoted</th>
                  <th className="font-medium px-4 py-2">Actual</th>
                  <th className="font-medium px-4 py-2">Variance</th>
                  <th className="font-medium px-4 py-2">Over-run cost</th>
                  <th className="text-left font-medium px-4 py-2">Who (actual hours)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const isOver = r.varianceHours > 0;
                  return (
                    <tr key={r.job.id} className={`text-right ${isOver ? "bg-red-50/50" : ""}`}>
                      <td className="text-left px-4 py-2">
                        <Link href={`/dashboard/jobs/${r.job.id}`} prefetch={false} className="font-medium text-slate-800 hover:underline">
                          #{r.job.job_number ?? "?"} {r.job.title}
                        </Link>
                        {r.job.customer && <span className="block text-xs text-slate-400">{r.job.customer}</span>}
                      </td>
                      <td className="text-left px-4 py-2 text-xs text-slate-500">{SOURCE_LABEL[r.source]}</td>
                      <td className="px-4 py-2">{h(r.quotedHours)}</td>
                      <td className="px-4 py-2">
                        {h(r.actualHours)}
                        {r.variationHours > 0 && <span className="block text-[10px] text-slate-400">+{h(r.variationHours)} variations</span>}
                      </td>
                      <td className={`px-4 py-2 font-semibold ${isOver ? "text-red-600" : "text-green-700"}`}>
                        {r.varianceHours > 0 ? "+" : ""}{h(r.varianceHours)} ({pct(r.variancePct)})
                      </td>
                      <td className="px-4 py-2 text-red-600">{isOver ? money(r.overrunCost) : "—"}</td>
                      <td className="text-left px-4 py-2 text-xs text-slate-600">
                        {r.byPerson.map((p) => `${name(p.staff_id)} ${h(p.hours)}`).join(", ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {people.length > 0 && (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr className="text-right">
                  <th className="text-left font-medium px-4 py-2">By person</th>
                  <th className="font-medium px-4 py-2">Jobs</th>
                  <th className="font-medium px-4 py-2">Share of quoted</th>
                  <th className="font-medium px-4 py-2">Actual</th>
                  <th className="font-medium px-4 py-2">Variance</th>
                  <th className="font-medium px-4 py-2">Jobs over</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {people.map((p) => (
                  <tr key={p.staff_id} className="text-right">
                    <td className="text-left px-4 py-2 font-medium text-slate-800">{name(p.staff_id)}</td>
                    <td className="px-4 py-2">{p.jobs}</td>
                    <td className="px-4 py-2">{h(p.quotedShare)}</td>
                    <td className="px-4 py-2">{h(p.actualHours)}</td>
                    <td className={`px-4 py-2 font-semibold ${p.varianceHours > 0 ? "text-red-600" : "text-green-700"}`}>
                      {p.varianceHours > 0 ? "+" : ""}{h(p.varianceHours)}
                    </td>
                    <td className="px-4 py-2">{p.overJobs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
      <p className="text-xs text-slate-500">
        Quoted hours come from an accepted quote&apos;s hourly lines, else the builder&apos;s PO hours, else the job&apos;s estimate.
        Travel and variation time aren&apos;t counted against the quote. Nobody is quoted individually, so each person&apos;s
        share of a job&apos;s quoted hours is in proportion to the hours they put in.
      </p>
    </div>
  );
}
