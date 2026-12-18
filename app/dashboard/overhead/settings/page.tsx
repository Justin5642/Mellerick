export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { CostModelUnavailable } from "@/components/overhead/not-ready";
import { CostSettingsForm } from "@/components/overhead/cost-settings-form";
import { Card, CardContent } from "@/components/ui/card";
import { money, rate } from "@/components/overhead/format";

// Cost settings (cost_settings, 0142 — a draft, not applied yet) and the
// dated rate snapshots.

export default async function CostSettingsPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const db = await createClient();
  const res = await loadCostModel(db);
  if (!res.ready) return <CostModelUnavailable result={res} />;
  const { data: snaps } = await db
    .from("cost_rate_snapshots")
    .select("id, taken_at, reason, overhead_total, productive_hours, overhead_rate, estimated")
    .order("taken_at", { ascending: false })
    .limit(20);

  return (
    <div className="space-y-6">
      <CostSettingsForm settings={res.model.settings} />
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-100">
            <h2 className="font-semibold text-slate-900 text-sm">Rate history</h2>
            <p className="text-xs text-slate-500">
              A dated copy of the rates is kept each time overhead or wages change, so old jobs are judged against the rates of
              their time.
            </p>
          </div>
          {(snaps ?? []).length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-6">No changes recorded yet — the first save makes one.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr className="text-right">
                  <th className="text-left font-medium px-4 py-2">When</th>
                  <th className="text-left font-medium px-4 py-2">Change</th>
                  <th className="font-medium px-4 py-2">Overhead</th>
                  <th className="font-medium px-4 py-2">Productive hours</th>
                  <th className="font-medium px-4 py-2">Overhead rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(snaps ?? []).map((s) => (
                  <tr key={s.id as string} className="text-right">
                    <td className="text-left px-4 py-2 text-slate-600">
                      {new Date(s.taken_at as string).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="text-left px-4 py-2 text-slate-600">{(s.reason as string | null) ?? "—"}</td>
                    <td className="px-4 py-2">{money(Number(s.overhead_total))}</td>
                    <td className="px-4 py-2">{Math.round(Number(s.productive_hours)).toLocaleString("en-AU")} h{s.estimated ? " (est.)" : ""}</td>
                    <td className="px-4 py-2">{s.overhead_rate === null ? "—" : rate(Number(s.overhead_rate))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
