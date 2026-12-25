export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { businessDateParts } from "@/lib/date";
import { lastMonths, monthLabel } from "@/lib/day-works-report";
import { loadExtraWorkReport } from "@/lib/extra-work-office";
import { Card, CardContent } from "@/components/ui/card";

// Reports → Extra work (0144, a draft). Office/admin; read as the caller.
// Per month (last 12, by the month the office decided): how many were
// charged and for how much (the charge variations' totals, ex GST), how many
// absorbed and the hours given away, how much rework cost (the mistake's
// cost lines — labour at payroll rates is admin only; office sees the hours),
// and how many became variations. Below: variations from extra work still
// waiting on the client's written approval. Sums in lib/extra-work-office.ts.

const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hrs = (n: number) => `${Math.round(n * 10) / 10} h`;

export default async function ExtraWorkReportPage() {
  const viewer = await getViewer();
  const role = viewer?.profile?.role;
  if (role !== "admin" && role !== "office") {
    return <div className="p-6 text-sm text-muted-foreground">The Extra work report is for the office.</div>;
  }
  const isAdmin = role === "admin";
  const now = businessDateParts();
  const months = lastMonths(`${now.year}-${String(now.month).padStart(2, "0")}`, 12);
  const db = await createClient();
  const loaded = await loadExtraWorkReport(db as never, months, { withRates: isAdmin });

  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <div className="space-y-1">
        <Link href="/dashboard/reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Reports
        </Link>
        <h1 className="text-2xl font-bold text-foreground">Extra work</h1>
        <p className="text-sm text-muted-foreground">
          What the crew did beyond what they were sent to do, and what the office decided — the last 12 months by the month it was decided, ex GST.
        </p>
      </div>
      {!loaded.ready ? (
        <p className="text-sm text-muted-foreground">Extra work arrives with the 0144 database update, which hasn&apos;t been applied yet.</p>
      ) : (
        <>
          {loaded.error && <p className="text-sm text-amber-700">{loaded.error}</p>}
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Waiting on the office" value={String(loaded.report.undecided)} href="/dashboard/extra-work" />
            <Stat label="Charged (12 months)" value={money(loaded.report.totals.chargedValue)} />
            <Stat label="Absorbed hours" value={hrs(loaded.report.totals.absorbedHours)} />
            <Stat label="Waiting on client approval" value={String(loaded.report.waitingOnClient)} />
          </div>
          <Card>
            <CardContent className="pt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3">Month</th>
                    <th className="py-2 pr-3 text-right">Decided</th>
                    <th className="py-2 pr-3 text-right">Charged</th>
                    <th className="py-2 pr-3 text-right">Value charged</th>
                    <th className="py-2 pr-3 text-right">Variations</th>
                    <th className="py-2 pr-3 text-right">Absorbed</th>
                    <th className="py-2 pr-3 text-right">Hours absorbed</th>
                    <th className="py-2 pr-3 text-right">Rework</th>
                    <th className="py-2 text-right">Rework cost</th>
                  </tr>
                </thead>
                <tbody>
                  {loaded.report.months.map((m) => (
                    <tr key={m.month} className="border-t">
                      <td className="py-2 pr-3">{monthLabel(m.month)}</td>
                      <td className="py-2 pr-3 text-right">{m.decided}</td>
                      <td className="py-2 pr-3 text-right">{m.charged}</td>
                      <td className="py-2 pr-3 text-right">{money(m.chargedValue)}</td>
                      <td className="py-2 pr-3 text-right">{m.variations}</td>
                      <td className="py-2 pr-3 text-right">{m.absorbed}</td>
                      <td className="py-2 pr-3 text-right">{hrs(m.absorbedHours)}</td>
                      <td className="py-2 pr-3 text-right">{m.rework}</td>
                      <td className="py-2 text-right">
                        {money(m.reworkCost)}
                        {m.reworkHiddenHours > 0 ? <span className="text-xs text-muted-foreground"> + {hrs(m.reworkHiddenHours)}</span> : null}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold">
                    <td className="py-2 pr-3">Total</td>
                    <td className="py-2 pr-3 text-right">{loaded.report.totals.decided}</td>
                    <td className="py-2 pr-3 text-right">{loaded.report.totals.charged}</td>
                    <td className="py-2 pr-3 text-right">{money(loaded.report.totals.chargedValue)}</td>
                    <td className="py-2 pr-3 text-right">{loaded.report.totals.variations}</td>
                    <td className="py-2 pr-3 text-right">{loaded.report.totals.absorbed}</td>
                    <td className="py-2 pr-3 text-right">{hrs(loaded.report.totals.absorbedHours)}</td>
                    <td className="py-2 pr-3 text-right">{loaded.report.totals.rework}</td>
                    <td className="py-2 text-right">{money(loaded.report.totals.reworkCost)}</td>
                  </tr>
                </tbody>
              </table>
              {!isAdmin && loaded.report.totals.reworkHiddenHours > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Rework labour is costed at payroll rates, which only admins see — the hours are shown beside the cost instead.
                </p>
              )}
            </CardContent>
          </Card>
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">
              Variations from extra work waiting on the client ({loaded.waiting.length}
              {loaded.report.pendingVariations > 0 ? `, ${loaded.report.pendingVariations} not yet priced` : ""})
            </h2>
            {loaded.waiting.length === 0 ? (
              <p className="text-sm text-muted-foreground">None — every variation from extra work has the client&apos;s written approval.</p>
            ) : (
              <Card>
                <CardContent className="pt-4 divide-y">
                  {loaded.waiting.map((w) => (
                    <div key={w.variationId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <div className="min-w-0">
                        <Link href={`/dashboard/jobs/${w.jobId}?tab=variations&variation=${w.variationId}`} className="font-medium hover:underline">
                          {w.jobNumber != null ? `#${w.jobNumber} ` : ""}
                          {w.jobTitle ?? "Job"}
                        </Link>
                        <p className="text-xs text-muted-foreground truncate">{w.description}</p>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {w.status === "pending_approval" ? "Not yet priced" : "Priced"}
                        {w.estimate != null ? ` · estimate ${money(w.estimate)}` : ""}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  const body = (
    <Card>
      <CardContent className="pt-4 pb-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold text-foreground">{value}</p>
      </CardContent>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
