export const dynamic = "force-dynamic";

import Link from "next/link";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { dateKeyInBusinessTZ, formatDateTime } from "@/lib/date";
import { loadHoursGapWeeks } from "@/lib/hours-gap-data";
import { PROBLEM_LABELS, hoursGapCsv } from "@/lib/hours-gap";
import { periodLabel } from "@/lib/hours-gap-email";
import { DownloadCsvButton } from "@/components/reports/download-csv-button";
import { HoursGapTrend } from "@/components/reports/hours-gap-trend";
import { HoursGapPeople } from "@/components/reports/hours-gap-people";
import { HoursGapLinkRow, HoursGapSettings, HoursGapSyncButton } from "@/components/reports/hours-gap-controls";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";

// Reports → Hours gap (Justin, Dec 2026): per person per pay week, the hours
// we paid (Xero timesheets, leave, public holidays) against the hours clocked
// to jobs, with non-job time beside it. Office/admin. Every read runs as the
// viewer (RLS). The gap in DOLLARS shows only for the director: the page asks
// the database whether the viewer is one (is_director_caller()) and only then
// asks for rates (hours_gap_costs(), which refuses anyone else). Maths in
// lib/hours-gap.ts; migration 0145 — a draft, not applied yet.

const hrs = (n: number) => `${n.toLocaleString("en-AU", { maximumFractionDigits: 1 })} h`;
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-AU")}`;

export default async function HoursGapPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const viewer = await getViewer();
  const role = viewer?.profile?.role;
  if (role !== "admin" && role !== "office") {
    return <div className="p-6 text-sm text-slate-500">The hours gap report is for the office.</div>;
  }
  const params = await searchParams;
  const supabase = await createClient();
  const director = await supabase.rpc("is_director_caller");
  const isDirector = !director.error && director.data === true;

  const today = dateKeyInBusinessTZ(new Date());
  const loaded = await loadHoursGapWeeks({ db: supabase, weekStart: params.week ?? null, count: 8, costs: isDirector, todayKey: today });

  const header = (
    <div className="space-y-1">
      <Link href="/dashboard/reports" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="w-4 h-4" /> Reports
      </Link>
      <h1 className="text-2xl font-bold text-slate-900">Hours gap</h1>
      <p className="text-sm text-slate-500">
        Hours paid in Xero against hours clocked to jobs, per pay week. Gap = worked paid hours (paid − leave − public holidays) − job hours; negative means more was clocked than paid.
      </p>
    </div>
  );

  if (!loaded.ok) {
    return (
      <div className="p-6 space-y-3">
        {header}
        <p className="text-sm text-slate-600">
          {loaded.missing ? "The hours gap report isn't switched on yet (database change 0145)." : "Couldn't load the report. Try again shortly."}
        </p>
      </div>
    );
  }

  const { current: report, reports, periods, state } = loaded;
  const t = report.totals;
  const withDollars = loaded.withCosts;
  const staffRes = await supabase.from("profiles").select("id, full_name").eq("is_active", true).order("full_name");
  const pairedStaff = new Set(report.people.map((p) => p.staffId));
  const staffForLinking = ((staffRes.data ?? []) as { id: string; full_name: string | null }[]).filter((s) => !pairedStaff.has(s.id));
  let onCostPct: number | null = null;
  if (isDirector) {
    const oc = await supabase.from("hours_gap_director_settings").select("on_cost_pct").maybeSingle();
    onCostPct = oc.data ? Number((oc.data as { on_cost_pct: number }).on_cost_pct) : null;
  }
  const names = new Map(report.people.map((p) => [p.staffId, p.name]));
  const trend = reports.map((r) => ({ week: periodLabel(r.period.start, r.period.end).replace(/ \d{4}$/, ""), gapPct: r.totals.gapPct }));
  const prev = periods.length > 1 ? periods[periods.length - 2].start : null;
  const latestCompleted = !params.week;

  const stat = (label: string, value: string, tone = "text-slate-900") => (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-slate-500 mb-1">{label}</div>
        <p className={`text-xl font-bold ${tone}`}>{value}</p>
      </CardContent>
    </Card>
  );

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {header}
        <div className="flex flex-wrap items-center gap-2">
          <DownloadCsvButton csv={hoursGapCsv(report)} fileName={`hours-gap-${report.period.start}.csv`} />
          <HoursGapSyncButton />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {prev && (
          <Link href={`/dashboard/reports/hours-gap?week=${prev}`} className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50">
            ← Earlier week
          </Link>
        )}
        <span className="font-medium text-slate-800">Pay week {periodLabel(report.period.start, report.period.end)}</span>
        {!latestCompleted && (
          <Link href="/dashboard/reports/hours-gap" className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50">
            Latest week →
          </Link>
        )}
        <span className="text-slate-500">
          Last synced {state.last_ok_at ? formatDateTime(state.last_ok_at) : "never"}
          {state.last_error ? <span className="ml-2 text-red-600">· {state.last_error}</span> : null}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        {stat("Paid", hrs(t.paid))}
        {stat("Worked paid", hrs(t.work))}
        {stat("Clocked to jobs", hrs(t.job))}
        {stat("Non-job time", hrs(t.nonJob))}
        {stat("Gap", `${hrs(t.gap)}${t.gapPct === null ? "" : ` (${t.gapPct}%)`}`, t.gapPct !== null && Math.abs(t.gapPct) > loaded.flagPct ? "text-amber-700" : "text-slate-900")}
        {withDollars && t.gapDollars !== null && stat("Gap cost", money(t.gapDollars), "text-red-700")}
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <h2 className="font-semibold text-slate-900">People</h2>
          <HoursGapPeople people={report.people} withDollars={withDollars} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <h2 className="font-semibold text-slate-900 mb-2">Team gap % — last 8 pay weeks</h2>
          <div className="h-56">
            <HoursGapTrend data={trend} flagPct={loaded.flagPct} />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="p-4 space-y-2">
            <h2 className="font-semibold text-slate-900">Data problems ({report.problems.length})</h2>
            <p className="text-xs text-slate-500">Listed, never fixed by the app — correct them in the Time tab or in Xero.</p>
            {report.problems.length === 0 ? (
              <p className="text-sm text-slate-500">None this week.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {report.problems.map((p, i) => (
                  <li key={`${p.kind}-${p.staffId}-${p.date}-${i}`} className="py-1.5">
                    <span className="font-medium text-amber-700">{PROBLEM_LABELS[p.kind]}</span> · {names.get(p.staffId) ?? "Unknown"} · {p.date} — {p.detail}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-2">
            <h2 className="font-semibold text-slate-900">Not paired with Xero</h2>
            {loaded.unmatchedEmployees.length === 0 && report.unmatchedStaff.length === 0 ? (
              <p className="text-sm text-slate-500">Everyone is paired.</p>
            ) : (
              <>
                {loaded.unmatchedEmployees.length > 0 && (
                  <div>
                    <p className="text-xs text-slate-500">Xero employees with no app staff member{role === "admin" ? " — pick who they are:" : " (an admin can pair them):"}</p>
                    <ul>
                      {loaded.unmatchedEmployees.map((e) =>
                        role === "admin" ? (
                          <HoursGapLinkRow key={e.id} employee={e} staff={staffForLinking} />
                        ) : (
                          <li key={e.id} className="py-1 text-sm text-slate-800">{e.name}</li>
                        )
                      )}
                    </ul>
                  </div>
                )}
                {report.unmatchedStaff.length > 0 && (
                  <div>
                    <p className="text-xs text-slate-500 mt-2">Clocked time this week but not in Xero:</p>
                    <p className="text-sm text-slate-800">{report.unmatchedStaff.map((s) => s.full_name ?? "Unnamed").join(", ")}</p>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {(role === "admin" || isDirector) && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <h2 className="font-semibold text-slate-900">Settings</h2>
            <HoursGapSettings flagPct={loaded.flagPct} onCostPct={onCostPct} canFlag={role === "admin"} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

