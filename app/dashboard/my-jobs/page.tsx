export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Briefcase, Clock, MapPin, Navigation } from "lucide-react";
import Link from "next/link";
import { anchorForDateKey, dateKeyInBusinessTZ, formatTime, formatDate } from "@/lib/date";
import { scheduleDays } from "@/lib/scheduling";
import { formatScheduleDates, nextScheduleDay, scheduleDayOn } from "@/lib/schedule-form";
import { jobStatusColors } from "@/lib/badge-colors";
import { isSentBack } from "@/lib/sent-back";
import { jobsStillOnMyJobs, MY_JOBS_ACTION_SOURCES, type ActionedBooking } from "@/lib/my-jobs-actioned";

// Only what the cards below render (admin_status = the "Sent back" tag, 0122).
// Technicians land here, so the job row is
// named column by column rather than "*" — nothing on it they do not see.
const JOB_COLUMNS =
  "id, job_number, title, status, admin_status, scheduled_start, scheduled_end, schedule_daily, customers(name), sites(address_line1, suburb, site_lat, site_lng)";

const IN_CHUNK = 100;
function chunks<T>(ids: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(ids.slice(i, i + IN_CHUNK));
  return out;
}

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Drop the jobs this user has finished for the day or signed off (a stage)
 * since, unless they are booked on a later day or clocked on again
 * (lib/my-jobs-actioned.ts — the phone's My Jobs does the same). Reads as the
 * caller, named columns only (no hours, no rate). A failed read hides nothing.
 */
async function withoutActionedJobs<J extends { id: string; scheduled_start: string | null; scheduled_end: string | null; schedule_daily: boolean | null }>(
  supabase: Db,
  userId: string,
  jobs: J[],
): Promise<J[]> {
  if (jobs.length === 0) return jobs;
  try {
    const noteReads = await Promise.all(
      chunks(jobs.map((j) => j.id)).map((ids) =>
        supabase
          .from("job_notes")
          .select("job_id, created_at")
          .eq("author_id", userId)
          .in("source", [...MY_JOBS_ACTION_SOURCES])
          .in("job_id", ids)
          .order("created_at", { ascending: false }),
      ),
    );
    if (noteReads.some((r) => r.error)) throw noteReads.find((r) => r.error)!.error;
    const actions = noteReads
      .flatMap((r) => (r.data ?? []) as { job_id: string | null; created_at: string | null }[])
      .filter((n): n is { job_id: string; created_at: string } => !!n.job_id && !!n.created_at)
      .map((n) => ({ job_id: n.job_id, at: n.created_at }));
    if (actions.length === 0) return jobs;
    const actioned = [...new Set(actions.map((a) => a.job_id))];

    const [bookingReads, entryReads] = await Promise.all([
      Promise.all(
        chunks(actioned).map((ids) =>
          supabase.from("job_bookings").select("job_id, staff_id, starts_at, ends_at, daily").eq("staff_id", userId).in("job_id", ids),
        ),
      ),
      Promise.all(
        chunks(actioned).map((ids) =>
          supabase
            .from("time_entries")
            .select("job_id, clock_in")
            .eq("staff_id", userId)
            .eq("entry_type", "work")
            .in("job_id", ids)
            .order("clock_in", { ascending: false }),
        ),
      ),
    ]);
    if (entryReads.some((r) => r.error)) throw entryReads.find((r) => r.error)!.error;
    // No bookings table / a failed read: the job's own window stands in.
    const bookings: ActionedBooking[] = bookingReads.some((r) => r.error)
      ? jobs
          .filter((j) => j.scheduled_start)
          .map((j) => ({ job_id: j.id, staff_id: userId, starts_at: j.scheduled_start as string, ends_at: j.scheduled_end, daily: !!j.schedule_daily }))
      : bookingReads.flatMap((r) => (r.data ?? []) as ActionedBooking[]);
    const clockOns = entryReads
      .flatMap((r) => (r.data ?? []) as { job_id: string | null; clock_in: string | null }[])
      .filter((e): e is { job_id: string; clock_in: string } => !!e.job_id && !!e.clock_in);
    return jobsStillOnMyJobs(jobs, userId, { actions, bookings, clockOns });
  } catch (e) {
    console.warn("[my-jobs] couldn't check finished-for-today jobs; showing all:", e);
    return jobs;
  }
}

function JobCard({ job }: { job: any }) {
  // A multi-day job's times are its daily hours (scheduleDays' first block
  // has the same time of day as every other).
  const block = scheduleDays(job)[0];
  const address = job.sites
    ? `${job.sites.address_line1}, ${job.sites.suburb}`
    : null;
  const wazeUrl = job.sites?.site_lat && job.sites?.site_lng
    ? `https://waze.com/ul?ll=${job.sites.site_lat},${job.sites.site_lng}&navigate=yes`
    : address
    ? `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes`
    : null;

  return (
    <div className="flex items-start justify-between px-6 py-4 hover:bg-slate-50 transition-colors">
      <Link prefetch={false} href={`/dashboard/jobs/${job.id}`} className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="font-medium text-sm text-slate-900">#{job.job_number} — {job.title}</p>
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobStatusColors[job.status]}`}>
            {job.status.replace("_", " ")}
          </span>
          {isSentBack(job) && (
            <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-red-100 text-red-700">Sent back</span>
          )}
        </div>
        <p className="text-xs text-slate-500 mt-0.5">{job.customers?.name}</p>
        {address && (
          <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
            <MapPin className="w-3 h-3" />{address}
          </p>
        )}
        {block && (
          <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
            <Clock className="w-3 h-3" />{formatTime(block.startIso)}
            {job.scheduled_end ? ` — ${formatTime(block.endIso)}` : ""}
            {job.schedule_daily ? ` daily · ${formatScheduleDates(job)}` : ""}
          </p>
        )}
      </Link>
      {wazeUrl && (
        <a href={wazeUrl} target="_blank" rel="noopener noreferrer" className="ml-4 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-blue-600 border border-blue-200 rounded-lg px-3 py-1.5 hover:bg-blue-50 transition-colors">
            <Navigation className="w-3.5 h-3.5" />Waze
          </div>
        </a>
      )}
    </div>
  );
}

export default async function MyJobsPage() {
  const viewer = await getViewer();
  const user = viewer?.user;
  if (!user) redirect("/login");

  const supabase = await createClient();

  // "Mine" is ANY current assignee (job_assignments, migration 0059), not
  // just jobs.assigned_to — that column only names the crew's primary, so
  // filtering on it alone hid crew jobs from everyone else on the crew.
  // Same rule as user_can_manage_job() and the mobile My Jobs list.
  //
  // The two halves run in parallel and are merged here, rather than reading
  // the crew's job ids first and feeding them into a second jobs query: same
  // rows, one database round trip instead of two in sequence.
  const [{ data: primary }, { data: crew }] = await Promise.all([
    supabase
      .from("jobs")
      .select(JOB_COLUMNS)
      .eq("assigned_to", user.id)
      .not("status", "in", '("completed","cancelled")'),
    supabase
      .from("job_assignments")
      .select(`jobs!inner(${JOB_COLUMNS})`)
      .eq("staff_id", user.id)
      .not("jobs.status", "in", '("completed","cancelled")'),
  ]);

  const byId = new Map<string, any>();
  for (const job of primary ?? []) byId.set(job.id, job);
  for (const row of (crew ?? []) as any[]) if (row.jobs) byId.set(row.jobs.id, row.jobs);

  // Finished for the day / signed off → off the list until booked on a later
  // day or clocked on again. Still findable from the Jobs list and search.
  const visible = await withoutActionedJobs(supabase, user.id, [...byId.values()]);

  // "Today" is every job BOOKED today (occupiesDay), so a multi-day job
  // (schedule_daily, 0071) that started on Monday is still here on
  // Wednesday. Everything else is "Upcoming", dated and ordered by its next
  // booked day — or, once every booked day is behind it (still open), by its
  // start, which sorts it first as before. Unscheduled last.
  const todayKey = dateKeyInBusinessTZ(new Date());
  const rows = visible.map((job) => ({
    job,
    today: scheduleDayOn(job, todayKey),
    next: nextScheduleDay(job, todayKey),
  }));
  const sortKey = (r: (typeof rows)[number]) => {
    const iso = r.today?.startIso ?? r.next?.startIso ?? r.job.scheduled_start;
    return iso ? new Date(iso).getTime() : Number.POSITIVE_INFINITY;
  };
  rows.sort((a, b) => sortKey(a) - sortKey(b));

  const jobs = rows.map((r) => r.job);
  const todayJobs = rows.filter((r) => r.today).map((r) => r.job);
  const upcomingJobs = rows
    .filter((r) => !r.today)
    .map((r) => ({ job: r.job, dateKey: r.next?.dateKey ?? (r.job.scheduled_start ? dateKeyInBusinessTZ(r.job.scheduled_start) : null) }));

  return (
    <div className="p-6 space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">My Jobs</h1>
        <p className="text-slate-500 text-sm mt-1">{formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" })}</p>
      </div>

      {/* Today */}
      <div>
        <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Today</h2>
        <Card>
          <CardContent className="p-0">
            {todayJobs.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-slate-400">
                <Briefcase className="w-8 h-8 mb-2 opacity-40" />
                <p className="text-sm">No jobs scheduled for today</p>
              </div>
            ) : (
              <div className="divide-y">
                {todayJobs.map(job => <JobCard key={job.id} job={job} />)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Upcoming */}
      {upcomingJobs.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Upcoming</h2>
          <Card>
            <CardContent className="p-0">
              <div className="divide-y">
                {upcomingJobs.map(({ job, dateKey }) => (
                  <div key={job.id}>
                    {dateKey && (
                      <p className="text-xs font-medium text-slate-400 px-6 pt-3">{formatDate(anchorForDateKey(dateKey), { weekday: "short", day: "numeric", month: "short" })}</p>
                    )}
                    <JobCard job={job} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {jobs.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-slate-400">
            <Briefcase className="w-12 h-12 mb-3 opacity-40" />
            <p className="text-sm font-medium">No jobs assigned to you</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
