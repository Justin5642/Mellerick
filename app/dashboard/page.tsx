export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Briefcase, Users, Receipt, AlertCircle, CheckCircle2, Clock, DollarSign, Droplets, CalendarDays, Plus, ClipboardCheck, UserCheck, TimerOff } from "lucide-react";
import Link from "next/link";
import { businessDateParts, dateKeyInBusinessTZ, formatDate, formatTime } from "@/lib/date";
import { businessDayRange, type ScheduleDay } from "@/lib/scheduling";
import { formatScheduleDates, scheduleDayOn, scheduleOverlapOrFilter } from "@/lib/schedule-form";
import { jobStatusColors, jobPriorityColors } from "@/lib/badge-colors";
import { computeNextDueDate, getDueStatus } from "@/lib/backflow";
import { redirect } from "next/navigation";

function StatCard({ title, value, icon: Icon, color, href }: {
  title: string; value: string | number; icon: React.ElementType; color: string; href: string;
}) {
  return (
    <Link prefetch={false} href={href}>
      <Card className="hover:shadow-md transition-shadow cursor-pointer">
        <CardContent className="flex items-center gap-4 p-6">
          <div className={`flex items-center justify-center w-12 h-12 rounded-xl ${color}`}>
            <Icon className="w-6 h-6 text-white" />
          </div>
          <div>
            <p className="text-sm text-muted-foreground">{title}</p>
            <p className="text-2xl font-bold">{value}</p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const viewer = await getViewer();
  const user = viewer?.user;

  // Guarded rather than asserted. `user!.id` below relied on the layout (and
  // now middleware) having redirected an unauthenticated visitor first — true
  // today, and a non-null assertion that outlives whichever of them is
  // refactored. This is the same check the layout makes, stated where the value
  // is actually used.
  if (!user) redirect("/login");

  // Today as a [Melbourne midnight, next Melbourne midnight) window, so the
  // database returns only jobs that can touch today instead of every open
  // scheduled job (DST changes happen at 2-3am, never at midnight, so both
  // ends are real instants). "Touch" is an overlap, not "starts today": a
  // multi-day job (schedule_daily, 0071) that began on Monday is still on
  // today's list on Wednesday. occupiesDay() then drops the rows whose span
  // only crosses today — a weekend inside a range, or the tail of a legacy
  // block that ran past midnight.
  const todayKey = dateKeyInBusinessTZ(new Date());
  const { dayStartIso: todayStart, dayEndIso: tomorrowStart } = businessDayRange(todayKey);
  // Yesterday, for the morning list (Stage 5, 31 Oct 2026): jobs booked
  // yesterday that nobody signed off, and clocks still running from before
  // today — the departures the phone missed (dead battery, app swiped away).
  const yesterdayKey = dateKeyInBusinessTZ(new Date(new Date(todayStart).getTime() - 12 * 60 * 60 * 1000));
  const { dayStartIso: yesterdayStart } = businessDayRange(yesterdayKey);

  const [
    { count: totalJobs },
    { count: activeJobs },
    { count: totalCustomers },
    { count: overdueInvoices },
    { data: recentJobs },
    { data: scheduledJobs },
    { data: backflowDevices },
    { data: unbilledVariations },
    { data: yesterdaysJobs },
    { data: runningClocks },
    { data: onClockNow },
  ] = await Promise.all([
    supabase.from("jobs").select("*", { count: "exact", head: true }),
    supabase.from("jobs").select("*", { count: "exact", head: true }).in("status", ["pending", "scheduled", "in_progress"]),
    supabase.from("customers").select("*", { count: "exact", head: true }).eq("is_active", true),
    supabase.from("invoices").select("*", { count: "exact", head: true }).eq("status", "overdue"),
    supabase.from("jobs")
      // jobs has 3 FK columns to profiles (assigned_to, created_by,
      // overtime_logged_by, voice_report_recorded_by), so an unhinted
      // "profiles(...)" embed is ambiguous and PostgREST rejects the whole
      // query (PGRST201) — the query silently returned no rows at all as a
      // result. Naming the alias "assigned_profile" (rather than
      // "assigned_to", which would collide with the raw uuid column)
      // and hinting the exact FK fixes both the failure and the collision.
      .select("id, job_number, title, status, priority, customers(name), assigned_profile:profiles!jobs_assigned_to_fkey(full_name)")
      .order("created_at", { ascending: false })
      .limit(8),
    supabase.from("jobs")
      .select("id, job_number, title, status, scheduled_start, scheduled_end, schedule_daily, customers(name), profiles!jobs_assigned_to_fkey(full_name)")
      .lt("scheduled_start", tomorrowStart)
      .or(scheduleOverlapOrFilter(todayStart))
      // Exclude only completed/cancelled (matching "My Jobs" and the Team
      // Schedule) instead of allow-listing specific statuses, so an on_hold
      // job scheduled for today still shows up here.
      .not("status", "in", '("completed","cancelled")')
      .order("scheduled_start"),
    // Due status only needs each device's latest PASSING test, so the embed
    // is filtered and limited to that one row in the database rather than
    // shipping every test ever recorded. Not an inner join: a device with no
    // pass still comes back (empty array) and stays "no_test", as before.
    supabase.from("backflow_devices")
      .select("test_frequency_months, backflow_tests(test_date)")
      .eq("is_active", true)
      .eq("backflow_tests.result", "pass")
      .order("test_date", { referencedTable: "backflow_tests", ascending: false })
      .limit(1, { referencedTable: "backflow_tests" }),
    // Approved variations not on an invoice yet (Approvals → Variations to invoice).
    // (The permanent QA fixture job's probe variation is excluded below.)
    supabase.from("job_variations").select("total_amount, jobs(title)").in("status", ["approved", "auto_approved"]).is("invoice_id", null),
    supabase.from("jobs")
      .select("id, job_number, title, status, scheduled_start, scheduled_end, schedule_daily, customers(name), profiles!jobs_assigned_to_fkey(full_name)")
      .lt("scheduled_start", todayStart)
      .or(scheduleOverlapOrFilter(yesterdayStart))
      .not("status", "in", '("completed","cancelled")')
      .order("scheduled_start"),
    supabase.from("time_entries")
      .select("id, clock_in, job_id, jobs!time_entries_job_id_fkey(job_number, title), profiles!time_entries_staff_id_fkey(full_name)")
      .is("clock_out", null)
      .eq("entry_type", "work")
      .lt("clock_in", todayStart)
      .order("clock_in"),
    // Crew on the clock now (UX review, Dec 2026): open WORK entries clocked on
    // today — who, which job, since when. Named columns only (never
    // rate_override); no hours × rate. Older open clocks are in "Needs a look".
    supabase.from("time_entries")
      .select("id, clock_in, job_id, jobs!time_entries_job_id_fkey(job_number, title), profiles!time_entries_staff_id_fkey(full_name)")
      .is("clock_out", null)
      .eq("entry_type", "work")
      .gte("clock_in", todayStart)
      .order("clock_in"),
  ]);

  // Booked yesterday, not signed off, and not simply carrying on today.
  const unfinishedYesterday = (yesterdaysJobs ?? []).filter(
    (job: any) => scheduleDayOn(job, yesterdayKey) !== null && scheduleDayOn(job, todayKey) === null
  );

  // Each job's block TODAY — a multi-day job's times are today's, and the
  // list is ordered by them rather than by the day the job first started.
  const todaysJobs = (scheduledJobs ?? [])
    .map((job: any) => ({ job, today: scheduleDayOn(job, todayKey) }))
    .filter((row): row is { job: any; today: ScheduleDay } => row.today !== null)
    .sort((a, b) => new Date(a.today.startIso).getTime() - new Date(b.today.startIso).getTime());

  const backflowDueCount = (backflowDevices ?? []).filter((device: any) => {
    const lastPass = (device.backflow_tests ?? [])[0];
    const nextDueDate = computeNextDueDate(lastPass?.test_date, Number(device.test_frequency_months));
    const status = getDueStatus(nextDueDate);
    return status === "overdue" || status === "due_soon";
  }).length;

  const { hour } = businessDateParts();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = viewer?.profile?.full_name?.split(" ")[0] ?? "there";

  return (
    <div className="p-6 space-y-6">
      {/* Greeting, then one row of quick actions (second UX review, Dec 2026):
          Open schedule stays first and primary (Justin, 15 Nov 2026), then New
          job, Approvals and My Jobs. Wraps on narrow screens. */}
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{greeting}, {firstName}</h1>
          <p className="text-slate-500 text-sm mt-1">{formatDate(new Date(), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        </div>
        <nav aria-label="Quick actions" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Link href="/dashboard/schedule" className={buttonVariants({ size: "lg", className: "px-4 bg-blue-600 text-white hover:bg-blue-700" })}>
            <CalendarDays />
            Open schedule
          </Link>
          <Link prefetch={false} href="/dashboard/jobs/new" className={buttonVariants({ variant: "outline", size: "lg", className: "px-4" })}>
            <Plus />
            New job
          </Link>
          <Link prefetch={false} href="/dashboard/approvals" className={buttonVariants({ variant: "outline", size: "lg", className: "px-4" })}>
            <ClipboardCheck />
            Approvals
          </Link>
          <Link prefetch={false} href="/dashboard/my-jobs" className={buttonVariants({ variant: "outline", size: "lg", className: "px-4" })}>
            <UserCheck />
            My Jobs
          </Link>
        </nav>
      </div>

      {/* Morning list: yesterday's loose ends (Stage 5). First on the page, red
          when a clock is still running, amber otherwise; each clock still running
          from a previous day gets a red bar, icon and badge (Dec 2026 UX review). */}
      {(unfinishedYesterday.length > 0 || (runningClocks ?? []).length > 0) && (
        <Card
          role="alert"
          className={(runningClocks ?? []).length > 0 ? "border-red-300 bg-red-50/60" : "border-amber-300 bg-amber-50/60"}
        >
          <CardHeader className="pb-3">
            <CardTitle className={`flex items-center gap-2 text-base font-semibold ${(runningClocks ?? []).length > 0 ? "text-red-800" : "text-amber-900"}`}>
              <AlertCircle className="w-5 h-5" />
              Needs a look from yesterday
              <span className="text-sm font-normal">
                ({[
                  (runningClocks ?? []).length > 0 ? `${(runningClocks ?? []).length} still clocked on` : null,
                  unfinishedYesterday.length > 0 ? `${unfinishedYesterday.length} not signed off` : null,
                ].filter(Boolean).join(" · ")})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y">
            {unfinishedYesterday.map((job: any) => (
              <Link prefetch={false} key={job.id} href={`/dashboard/jobs/${job.id}`} className="flex items-center justify-between gap-4 px-6 py-3 hover:bg-white/70">
                <span className="text-sm">
                  <span className="font-medium text-slate-800">#{job.job_number} — {job.title}</span>
                  <span className="text-slate-400"> · {job.profiles?.full_name ?? "Unassigned"}</span>
                </span>
                <Badge variant="outline" className="shrink-0 border-amber-300 bg-amber-100 text-amber-800">Booked yesterday, not signed off</Badge>
              </Link>
            ))}
            {(runningClocks ?? []).map((t: any) => (
              <Link prefetch={false} key={t.id} href={`/dashboard/jobs/${t.job_id}?tab=time`} className="flex flex-col gap-2 border-l-4 border-red-500 bg-red-100/50 px-6 py-3 hover:bg-red-100 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <span className="flex items-center gap-2 text-sm">
                  <TimerOff className="size-4 shrink-0 text-red-600" aria-hidden />
                  <span>
                    <span className="font-semibold text-slate-900">{t.profiles?.full_name ?? "Someone"}</span>
                    <span className="text-slate-600"> · #{t.jobs?.job_number} — {t.jobs?.title}</span>
                  </span>
                </span>
                <Badge className="shrink-0 bg-red-600 text-white">
                  Still clocked on since {formatDate(t.clock_in, { weekday: "short", day: "numeric", month: "short" })} {formatTime(t.clock_in)}
                </Badge>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Crew on the clock now, right under the loose ends (second UX review) —
          office/admin (the dashboard is office/admin). */}
      {(viewer?.profile?.role === "office" || viewer?.profile?.role === "admin") && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Crew on the clock ({(onClockNow ?? []).length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {(onClockNow ?? []).length === 0 ? (
              <p className="px-6 pb-4 text-sm text-slate-500">Nobody is clocked on right now.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 border-t">
              {((onClockNow ?? []) as unknown as {
                id: string;
                job_id: string;
                clock_in: string;
                jobs: { job_number: number | null; title: string | null } | null;
                profiles: { full_name: string | null } | null;
              }[]).map((t) => (
                <Link prefetch={false} key={t.id} href={`/dashboard/jobs/${t.job_id}?tab=time`} className="flex items-center justify-between gap-3 px-6 py-3 border-b hover:bg-slate-50">
                  <span className="text-sm">
                    <span className="font-medium text-slate-800">{t.profiles?.full_name ?? "Someone"}</span>
                    <span className="text-slate-500"> · #{t.jobs?.job_number} — {t.jobs?.title}</span>
                  </span>
                  <Badge variant="outline" className="shrink-0 border-green-200 bg-green-50 text-green-700">On since {formatTime(t.clock_in)}</Badge>
                </Link>
              ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Today's Jobs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-semibold">Today&rsquo;s Jobs</CardTitle>
          <Link href="/dashboard/schedule" className="text-sm text-blue-600 hover:underline font-medium">View schedule</Link>
        </CardHeader>
        <CardContent className="p-0">
          {todaysJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-slate-400">
              <Clock className="w-10 h-10 mb-3 opacity-40" />
              <p className="text-sm">No jobs scheduled for today.</p>
            </div>
          ) : (
            <div className="divide-y">
              {todaysJobs.map(({ job, today }) => (
                <Link prefetch={false} key={job.id} href={`/dashboard/jobs/${job.id}`} className="flex items-center gap-4 px-6 py-4 hover:bg-slate-50 transition-colors group">
                  <div className="text-center w-16 flex-shrink-0">
                    <p className="text-xs font-bold text-blue-600">{formatTime(today.startIso)}</p>
                    {job.scheduled_end && <p className="text-xs text-slate-400">{formatTime(today.endIso)}</p>}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                      #{job.job_number} — {job.title}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {job.customers?.name}
                      {job.profiles?.full_name ? ` · ${job.profiles.full_name}` : " · Unassigned"}
                      {job.schedule_daily ? ` · ${formatScheduleDates(job)}` : ""}
                    </p>
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize flex-shrink-0 ${jobStatusColors[job.status] ?? ""}`}>
                    {job.status.replace("_", " ")}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard title="Active Jobs" value={activeJobs ?? 0} icon={Briefcase} color="bg-blue-500" href="/dashboard/jobs" />
        <StatCard title="Total Jobs" value={totalJobs ?? 0} icon={CheckCircle2} color="bg-green-500" href="/dashboard/jobs" />
        <StatCard title="Customers" value={totalCustomers ?? 0} icon={Users} color="bg-violet-500" href="/dashboard/customers" />
        <StatCard title="Overdue Invoices" value={overdueInvoices ?? 0} icon={AlertCircle} color="bg-red-500" href="/dashboard/invoices" />
        <StatCard
          title="Variations to Invoice"
          value={(() => {
            const real = ((unbilledVariations ?? []) as { total_amount: number | null; jobs: { title: string | null } | null }[]).filter(
              (v) => !v.jobs?.title?.startsWith("QA FIXTURE")
            );
            const sum = real.reduce((acc, v) => acc + Number(v.total_amount ?? 0), 0);
            return `${real.length} · $${sum.toLocaleString("en-AU", { maximumFractionDigits: 0 })}`;
          })()}
          icon={Receipt}
          color="bg-emerald-600"
          href="/dashboard/approvals#unbilled-variations"
        />
        <StatCard title="Backflow Tests Due" value={backflowDueCount} icon={Droplets} color="bg-cyan-600" href="/dashboard/backflow" />
      </div>

      {/* Recent Jobs */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-semibold">Recent Jobs</CardTitle>
          <Link href="/dashboard/jobs" className="text-sm text-blue-600 hover:underline font-medium">View all</Link>
        </CardHeader>
        <CardContent className="p-0">
          {!recentJobs || recentJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400">
              <Briefcase className="w-10 h-10 mb-3 opacity-40" />
              <p className="text-sm">No jobs yet.</p>
              <Link href="/dashboard/jobs/new" className="mt-2 text-sm text-blue-600 hover:underline">Create your first job</Link>
            </div>
          ) : (
            <div className="divide-y">
              {recentJobs.map((job: any) => (
                <Link prefetch={false} key={job.id} href={`/dashboard/jobs/${job.id}`} className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 transition-colors group">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                        #{job.job_number} — {job.title}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      {job.customers?.name}
                      {job.assigned_profile?.full_name ? ` · ${job.assigned_profile.full_name}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 ml-4 flex-shrink-0">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobPriorityColors[job.priority] ?? ""}`}>
                      {job.priority}
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobStatusColors[job.status] ?? ""}`}>
                      {job.status.replace("_", " ")}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
