export const dynamic = "force-dynamic";

import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { anchorForDateKey, dateKeyInBusinessTZ, formatDate, shiftDateKey } from "@/lib/date";
import {
  MAX_SHIFT_HOURS,
  PERIOD_DAYS,
  parsePeriod,
  summariseStaffAttendance,
  type ReportBooking,
  type ReportEntry,
  type ReportSite,
} from "@/lib/staff-attendance-report";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft } from "lucide-react";

// Reports → Staff attendance & clocking (Justin, 2 Dec 2026). Per person, for
// the last 7 / 30 / 90 days: the jobs they were BOOKED to attend (job_bookings,
// 0079 — not jobs.assigned_to, which is only the crew's primary), how many
// booked days they turned up (a work clock-on on that job that day), and how
// well they clock on and off (on site at each end, closed by themselves within
// 16 h). Office/admin only; hours and counts only — no money. Every read runs
// as the viewer (RLS), paged, lookups chunked to 100 ids. Rules in
// lib/staff-attendance-report.ts.

const CHUNK = 100;
const ENTRY_COLUMNS =
  "id, job_id, staff_id, clock_in, clock_out, hours, entry_type, edited_by, clock_in_lat, clock_in_lng, clock_in_accuracy, clock_out_lat, clock_out_lng, clock_out_accuracy";
const MISSING = new Set(["42703", "PGRST204"]);

async function byIds<T>(db: SupabaseClient, table: string, columns: string, ids: Iterable<string>): Promise<T[]> {
  const uniq = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const { data, error } = await db.from(table).select(columns).in("id", uniq.slice(i, i + CHUNK));
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

const pctText = (p: number | null) => (p == null ? "—" : `${p}%`);
const pctTone = (p: number | null) => (p == null ? "text-slate-400" : p >= 90 ? "text-green-700" : p >= 75 ? "text-amber-700" : "text-red-700");
const part = (ok: number, of: number) => (of > 0 ? `${ok}/${of}` : "—");

export default async function StaffAttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const viewer = await getViewer();
  const role = viewer?.profile?.role;
  if (role !== "admin" && role !== "office") {
    return <div className="p-6 text-sm text-slate-500">The staff attendance report is for the office.</div>;
  }
  const days = parsePeriod((await searchParams).days);
  const now = new Date();
  const todayKey = dateKeyInBusinessTZ(now);
  const fromKey = shiftDateKey(todayKey, -days);
  // A day's worth of margin either side: day keys are Melbourne, instants are UTC.
  const fromIso = new Date(anchorForDateKey(fromKey).getTime() - 86_400_000).toISOString();
  const toIso = new Date(anchorForDateKey(todayKey).getTime() + 86_400_000).toISOString();
  const db = (await createClient()) as unknown as SupabaseClient;

  let rows;
  try {
    const bookingRead = (cols: string) =>
      fetchAllRows<ReportBooking>((c) =>
        db
          .from("job_bookings")
          .select(cols, c)
          .lt("starts_at", toIso)
          .or(`ends_at.is.null,ends_at.gte.${fromIso}`)
          .order("id") as never,
      );
    let bookings = await bookingRead("id, job_id, staff_id, starts_at, ends_at, daily, missed_at");
    if (!bookings.ok && MISSING.has(String((bookings as { code?: string }).code ?? ""))) {
      bookings = await bookingRead("id, job_id, staff_id, starts_at, ends_at, daily");
    }
    if (!bookings.ok) throw new Error(bookings.error);

    const entries = await fetchAllRows<ReportEntry>((c) =>
      db.from("time_entries").select(ENTRY_COLUMNS, c).eq("entry_type", "work").gte("clock_in", fromIso).order("id") as never,
    );
    if (!entries.ok) throw new Error(entries.error);

    const jobIds = new Set<string>([
      ...bookings.rows.map((b) => b.job_id),
      ...entries.rows.map((e) => e.job_id).filter((j): j is string => !!j),
    ]);
    const jobs = await byIds<{ id: string; status: string; sites: { site_lat: number | null; site_lng: number | null; geofence_radius_m: number | null } | null }>(
      db,
      "jobs",
      "id, status, sites(site_lat, site_lng, geofence_radius_m)",
      jobIds,
    );
    const profiles = await fetchAllRows<{ id: string; full_name: string | null }>((c) => db.from("profiles").select("id, full_name", c).order("id") as never);
    if (!profiles.ok) throw new Error(profiles.error);

    const jobStatus = new Map(jobs.map((j) => [j.id, j.status]));
    const sites = new Map<string, ReportSite>(
      jobs.filter((j) => j.sites).map((j) => [j.id, { lat: j.sites!.site_lat, lng: j.sites!.site_lng, fenceM: j.sites!.geofence_radius_m }]),
    );
    const names = new Map(profiles.rows.map((p) => [p.id, p.full_name?.trim() || "Unnamed"]));
    rows = summariseStaffAttendance({ bookings: bookings.rows, jobStatus, entries: entries.rows, sites, staffNames: names, fromKey, todayKey, now });
  } catch (err) {
    console.error("staff attendance report:", err instanceof Error ? err.message : err);
    return <div className="p-6 text-sm text-red-600">Couldn&apos;t load the staff attendance report. Try again.</div>;
  }

  const label = (k: string) => formatDate(anchorForDateKey(k), { day: "numeric", month: "short" });

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <Link href="/dashboard/reports" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Reports
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">Staff attendance &amp; clocking</h1>
        <p className="text-sm text-slate-500">
          {label(fromKey)} – {label(todayKey)}. Jobs each person was booked on (the schedule), whether they turned up, and how well they clock on and off.
        </p>
      </div>
      <div className="flex gap-2">
        {PERIOD_DAYS.map((d) => (
          <Link
            key={d}
            href={`/dashboard/reports/staff-attendance?days=${d}`}
            className={`rounded-full border px-3 py-1 text-sm ${d === days ? "border-blue-600 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}
          >
            Last {d} days
          </Link>
        ))}
      </div>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">Nobody was booked or clocked on in this period.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500">
                  <th className="px-3 py-2 font-medium">Staff</th>
                  <th className="px-3 py-2 text-right font-medium">Jobs booked</th>
                  <th className="px-3 py-2 text-right font-medium">Completed</th>
                  <th className="px-3 py-2 text-right font-medium">Booked days attended</th>
                  <th className="px-3 py-2 text-right font-medium">Didn&apos;t make it</th>
                  <th className="px-3 py-2 text-right font-medium">Hours clocked</th>
                  <th className="px-3 py-2 text-right font-medium">On site at clock-on</th>
                  <th className="px-3 py-2 text-right font-medium">On site at clock-off</th>
                  <th className="px-3 py-2 text-right font-medium">Clocked off properly</th>
                  <th className="px-3 py-2 text-right font-medium">Clocking score</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.staffId} className="border-b last:border-0">
                    <td className="px-3 py-2 font-medium text-slate-800">{r.name}</td>
                    <td className="px-3 py-2 text-right">{r.jobsBooked}</td>
                    <td className="px-3 py-2 text-right">{r.jobsCompleted}</td>
                    <td className="px-3 py-2 text-right">
                      <span className={`font-semibold ${pctTone(r.attendancePct)}`}>{pctText(r.attendancePct)}</span>
                      <span className="block text-xs text-slate-400">{part(r.attendedDays, r.bookedDays)} days</span>
                    </td>
                    <td className="px-3 py-2 text-right">{r.missedDays || "—"}</td>
                    <td className="px-3 py-2 text-right">{r.clockedHours.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{part(r.onSiteOn, r.onCheckedOn)}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{part(r.onSiteOff, r.offChecked)}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{part(r.closedProperly, r.closeChecked)}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${pctTone(r.clockingPct)}`}>{pctText(r.clockingPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <div className="space-y-1 text-xs text-slate-500">
        <p><strong>Jobs booked:</strong> different jobs the person was on the schedule for, on a day in the period (cancelled jobs left out). Completed = those jobs now completed.</p>
        <p><strong>Booked days attended:</strong> past booked days (today not counted) on which they clocked on to that job. &quot;Didn&apos;t make it&quot; = days they flagged themselves.</p>
        <p>
          <strong>Clocking score:</strong> every check below that could be made, passed. On site = the phone&apos;s position was inside the site&apos;s fence
          (only counted when the site has a map pin and the phone sent a position). Clocked off properly = they clocked off themselves within {MAX_SHIFT_HOURS} hours,
          not fixed afterwards by someone else.
        </p>
      </div>
    </div>
  );
}
