export const dynamic = "force-dynamic";

import Link from "next/link";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { dateKeyInBusinessTZ, formatDateTime } from "@/lib/date";
import { loadTurnoverReport } from "@/lib/turnover-report-data";
import {
  centreRows,
  hasPl,
  plFor,
  plSections,
  reportPeriods,
  sumPeriod,
  turnoverByCostCentre,
  turnoverByMonth,
  turnoverCsv,
  PL_GROUP_LABELS,
  type PlFigures,
} from "@/lib/turnover-report";
import { DownloadCsvButton } from "@/components/reports/download-csv-button";
import { TurnoverChart } from "@/components/reports/turnover-chart";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";

// Reports → Turnover & profit (Justin, 1 Dec 2026 — "same as Simpro … profit/
// loss would be better. Iggy uses this."). Office/admin, like the other
// finance reports built on the Xero mirror (0105 is office/admin read by RLS).
// Every read runs as the viewer. Maths in lib/turnover-report.ts.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-AU")}`;
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

const NOT_SYNCED =
  "Xero data hasn't been synced yet. An admin: Settings → Xero → Reconnect (it grants the P&L and payments read), then wait for the nightly sync — the first run backfills 24 months.";

export default async function TurnoverPage() {
  const viewer = await getViewer();
  const role = viewer?.profile?.role;
  if (role !== "admin" && role !== "office") {
    return <div className="p-6 text-sm text-slate-500">Turnover &amp; profit is for the office.</div>;
  }

  const today = dateKeyInBusinessTZ(new Date());
  const { months, periods, earliest } = reportPeriods(today);
  const supabase = await createClient();
  const loaded = await loadTurnoverReport(supabase, earliest);

  const header = (
    <div className="space-y-1">
      <Link href="/dashboard/reports" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="w-4 h-4" /> Reports
      </Link>
      <h1 className="text-2xl font-bold text-slate-900">Turnover &amp; profit</h1>
      <p className="text-sm text-slate-500">
        From Xero (synced nightly). Turnover = sales invoiced ex GST, by invoice date. Financial year July–June.
      </p>
    </div>
  );

  if (!loaded.ok) {
    return (
      <div className="p-6 space-y-3">
        {header}
        <p className="text-sm text-slate-600">
          {loaded.missing
            ? "The Xero data tables aren't set up yet (database change 0105), so there is nothing to show."
            : "Couldn't load the Xero figures. Try again shortly."}
        </p>
      </div>
    );
  }

  const turnover = turnoverByMonth(loaded.sales);
  const centres = loaded.split
    ? centreRows(turnoverByCostCentre(loaded.sales, loaded.split.links, loaded.split.pos, loaded.split.lines), loaded.split.centres)
    : null;
  const plAvailable = hasPl(loaded.pl, { from: earliest, to: months[months.length - 1] });
  const noSales = loaded.sales.length === 0;
  const sections = plSections(loaded.pl);
  const lastSync = loaded.sync
    .filter((s) => s.entity === "invoices" || s.entity === "pl_monthly")
    .map((s) => s.last_run_at)
    .filter((x): x is string => !!x)
    .sort()
    .pop();
  const syncErrors = loaded.sync.filter((s) => (s.entity === "invoices" || s.entity === "pl_monthly") && s.last_error);

  const plMonth = (m: string) => plFor(loaded.pl, { from: m, to: m });
  const chartData = months.map((m) => ({
    month: monthLabel(m),
    turnover: turnover.get(m) ?? 0,
    netProfit: hasPl(loaded.pl, { from: m, to: m }) ? plMonth(m).netProfit : null,
  }));
  const csv = turnoverCsv({ months, periods, turnover, centres, pl: loaded.pl, plAvailable });

  const cols = [...months.map((m) => ({ key: m, label: monthLabel(m), from: m, to: m, total: false })), ...periods.map((p) => ({ key: p.key, label: p.label, from: p.from, to: p.to, total: true }))];
  const th = "py-1 px-2 text-right font-medium whitespace-nowrap";
  const td = (total: boolean) => `py-1 px-2 text-right whitespace-nowrap ${total ? "font-semibold bg-slate-50" : ""}`;
  const plRow = (label: string, pick: (f: PlFigures) => string, strong = false) => (
    <tr className={`border-t border-slate-100 ${strong ? "font-semibold" : ""}`}>
      <td className="py-1 pr-3 text-left whitespace-nowrap sticky left-0 bg-white">{label}</td>
      {cols.map((c) => (
        <td key={c.key} className={td(c.total)}>
          {pick(plFor(loaded.pl, c))}
        </td>
      ))}
    </tr>
  );

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {header}
        {!noSales && <DownloadCsvButton csv={csv} fileName={`turnover-${today}.csv`} />}
      </div>

      {noSales && !plAvailable ? (
        <p className="text-sm text-slate-600">{NOT_SYNCED}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {periods.map((p) => {
              const pl = plFor(loaded.pl, p);
              return (
                <Card key={p.key}>
                  <CardContent className="p-4 space-y-1">
                    <div className="text-xs text-slate-500">{p.label}</div>
                    <div className="text-xl font-bold text-slate-900">{money(sumPeriod(turnover, p))}</div>
                    <div className="text-xs text-slate-500">turnover ex GST</div>
                    {hasPl(loaded.pl, p) && (
                      <div className="text-sm text-slate-700">
                        Net profit <span className={pl.netProfit < 0 ? "text-red-600 font-semibold" : "text-green-700 font-semibold"}>{money(pl.netProfit)}</span>
                        {" · "}GP {pct(pl.grossMarginPct)}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardContent className="p-4 space-y-2">
              <h2 className="font-semibold text-slate-900">Last 12 months</h2>
              <div className="h-72">
                <TurnoverChart data={chartData} showProfit={plAvailable} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 space-y-2">
              <h2 className="font-semibold text-slate-900">Turnover by line of business</h2>
              <p className="text-xs text-slate-500">
                An invoice the app sent to Xero is split across company cost centres by its builder PO&rsquo;s lines (by value) — the PO
                named on the invoice, else all the job&rsquo;s POs. Invoices keyed straight into Xero (and Simpro-era ones) are &ldquo;Not split&rdquo;.
              </p>
              <div className="overflow-x-auto">
                <table className="text-sm w-full">
                  <thead>
                    <tr className="text-xs text-slate-500">
                      <th className="py-1 pr-3 text-left sticky left-0 bg-white"> </th>
                      {cols.map((c) => (
                        <th key={c.key} className={th}>{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(centres ?? []).map((r) => (
                      <tr key={r.id || "not-split"} className="border-t border-slate-100">
                        <td className="py-1 pr-3 text-left whitespace-nowrap sticky left-0 bg-white">{r.name}</td>
                        {cols.map((c) => (
                          <td key={c.key} className={td(c.total)}>{money(sumPeriod(r.byMonth, c))}</td>
                        ))}
                      </tr>
                    ))}
                    <tr className="border-t border-slate-300 font-semibold">
                      <td className="py-1 pr-3 text-left sticky left-0 bg-white">Turnover</td>
                      {cols.map((c) => (
                        <td key={c.key} className={td(c.total)}>{money(sumPeriod(turnover, c))}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              {!centres && <p className="text-xs text-amber-700">The split by cost centre couldn&rsquo;t be read just now; the totals are complete.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 space-y-2">
              <h2 className="font-semibold text-slate-900">Profit &amp; loss</h2>
              {!plAvailable ? (
                <p className="text-sm text-slate-600">
                  No profit &amp; loss from Xero yet. Xero must be reconnected once to allow reading the P&amp;L (Settings → Xero →
                  Reconnect); the nightly sync then fills 24 months.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="text-sm w-full">
                      <thead>
                        <tr className="text-xs text-slate-500">
                          <th className="py-1 pr-3 text-left sticky left-0 bg-white"> </th>
                          {cols.map((c) => (
                            <th key={c.key} className={th}>{c.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {plRow("Income", (f) => money(f.income))}
                        {plRow("Cost of sales", (f) => money(f.costOfSales))}
                        {plRow("Gross profit", (f) => money(f.grossProfit), true)}
                        {plRow("Gross margin", (f) => pct(f.grossMarginPct))}
                        {plRow("Other income", (f) => money(f.otherIncome))}
                        {plRow("Operating expenses", (f) => money(f.expenses))}
                        {plRow("Net profit", (f) => money(f.netProfit), true)}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-1 pt-2">
                    <h3 className="text-sm font-medium text-slate-700">Account lines</h3>
                    {sections.map((s) => (
                      <details key={s.section} className="rounded border border-slate-100">
                        <summary className="cursor-pointer px-2 py-1 text-sm">
                          {s.section} <span className="text-xs text-slate-400">({PL_GROUP_LABELS[s.group]}, {s.accounts.length} lines)</span>
                        </summary>
                        <div className="overflow-x-auto">
                          <table className="text-xs w-full">
                            <thead>
                              <tr className="text-slate-500">
                                <th className="py-1 px-2 text-left sticky left-0 bg-white">Account</th>
                                {cols.map((c) => (
                                  <th key={c.key} className={th}>{c.label}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {s.accounts.map((a) => (
                                <tr key={a.account} className="border-t border-slate-100">
                                  <td className="py-1 px-2 text-left whitespace-nowrap sticky left-0 bg-white">{a.account}</td>
                                  {cols.map((c) => (
                                    <td key={c.key} className={td(c.total)}>{money(sumPeriod(a.byMonth, c))}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <p className="text-xs text-slate-400">
        {lastSync ? `Last Xero sync ${formatDateTime(lastSync)}.` : "No Xero sync recorded yet."}
        {syncErrors.length > 0 && " The last sync reported a problem, so the newest figures may be missing."}
        {" "}This month is a part month. Credit notes are not in the Xero copy yet, so a month with a credit note reads high by its amount.
      </p>
    </div>
  );
}
