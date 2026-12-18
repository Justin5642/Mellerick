"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Briefcase, Download, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { formatDate } from "@/lib/date";
import { formatScheduleDates } from "@/lib/schedule-form";
import { SkeletonRows } from "@/components/ui/loading-skeletons";
import { EmptyState } from "@/components/ui/empty-state";
import { jobStatusColors, jobPriorityColors } from "@/lib/badge-colors";
import { getJobStageLabel } from "@/lib/job-stages";
import { BASE_COLUMNS, LIST_COLUMNS, PAGE_SIZE, jobSearchFilter, latestStageByJob, type StageInfo } from "@/lib/jobs-list";
import { userMessage } from "@/lib/user-message";
import { applyScheduleChange, pushJobToCalendar, setJobAssignments, type ScheduleWriteClient } from "@/lib/schedule-dispatch";
import { BULK_PRIORITIES, BULK_STATUSES, bulkConfirmText, summariseBulk, type BulkResult } from "@/lib/jobs-bulk";
import {
  EMPTY_JOB_FILTERS,
  crewWith,
  hasPickedFilters,
  jobFiltersQuery,
  jobsCsv,
  scheduledRange,
  type JobFilters,
} from "@/lib/jobs-filters";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";

// Strip characters that would break a PostgREST or() filter string.
function cleanQuery(q: string) {
  return q.replace(/[,()%*\\"]/g, " ").trim();
}

// No job matches this id: an empty `in` list is not valid PostgREST.
const NO_JOB = "00000000-0000-0000-0000-000000000000";

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  scheduled: "Scheduled",
  in_progress: "In progress",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

const selectClass = "h-9 rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700";

// The first page arrives from the server (app/dashboard/jobs/page.tsx), so the
// list renders with the page instead of after this component has downloaded,
// started and made its own round trips. Search, filters and "load more" run here.
//
// Filters live in the URL (second UX review, Dec 2026 — lib/jobs-filters.ts):
// status, priority, and for office/admin technician and a scheduled-date range.
export function JobsListClient({
  initialJobs,
  initialTotal,
  initialStages,
  initialError,
  canCreate,
  initialFilters = EMPTY_JOB_FILTERS,
  staff = [],
}: {
  initialJobs: any[] | null;
  initialTotal: number | null;
  initialStages: [string, StageInfo][];
  initialError: string | null;
  canCreate: boolean;
  initialFilters?: JobFilters;
  staff?: { id: string; name: string }[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const pathname = usePathname();
  const [jobs, setJobs] = useState<any[] | null>(initialJobs);
  const [total, setTotal] = useState<number | null>(initialTotal);
  const [error, setError] = useState<string | null>(initialError);
  const [fetching, setFetching] = useState(initialJobs === null && !initialError);
  // The server already rendered the unfiltered first page; don't fetch it again.
  const skipInitialFetch = useRef(initialJobs !== null);
  const [search, setSearch] = useState(initialFilters.q);
  // Everything that drives the query: the debounced search plus the pickers.
  const [filters, setFilters] = useState<JobFilters>(initialFilters);
  const [loadingMore, setLoadingMore] = useState(false);
  // job_id -> most recent stage note. "Current stage" is where the last person
  // left off on that job; a separate concept from job.status (whole-job
  // lifecycle) shown alongside it. Fetched only for the jobs on screen.
  const [currentStageByJob, setCurrentStageByJob] = useState<Map<string, StageInfo>>(() => new Map(initialStages));
  // Bulk actions (second UX review, Dec 2026): office/admin only, jobs ticked
  // on screen. Cleared when the filters change. lib/jobs-bulk.ts.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const canBulk = canCreate;
  const staffName = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff]);

  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === cleanQuery(search) ? f : { ...f, q: cleanQuery(search) })), 300);
    return () => clearTimeout(t);
  }, [search]);

  // The URL follows the filters, so a refresh or a shared link shows the same view.
  useEffect(() => {
    const next = `${pathname}${jobFiltersQuery(filters)}`;
    if (next !== `${window.location.pathname}${window.location.search}`) router.replace(next, { scroll: false });
    setSelected(new Set());
  }, [filters, pathname, router]);

  function pick<K extends keyof JobFilters>(key: K, value: JobFilters[K]) {
    setFilters((f) => ({ ...f, [key]: value }));
  }

  function clearFilters() {
    setSearch("");
    setFilters(EMPTY_JOB_FILTERS);
  }

  // Search runs in the database. Customer and site matches are resolved to ids
  // first (PostgREST can't OR across embedded tables), then OR-ed with the
  // job's own columns. A technician filter is resolved to that person's job
  // ids (job_assignments) the same way.
  const fetchPage = useCallback(
    async (f: JobFilters, from: number) => {
      let filter: string | null = null;
      if (f.q) {
        const [{ data: customers }, { data: sites }] = await Promise.all([
          supabase.from("customers").select("id").ilike("name", `%${f.q}%`).limit(200),
          supabase.from("sites").select("id").or(`name.ilike.%${f.q}%,address_line1.ilike.%${f.q}%,suburb.ilike.%${f.q}%`).limit(200),
        ]);
        // Indexed terms only — see jobSearchFilter (lib/jobs-list.ts).
        filter = jobSearchFilter(f.q, (customers ?? []).map((c) => c.id), (sites ?? []).map((s) => s.id));
      }
      let techJobIds: string[] | null = null;
      if (f.tech) {
        const { data, error: techError } = await supabase.from("job_assignments").select("job_id").eq("staff_id", f.tech).limit(2000);
        if (techError) return { data: null, error: techError, count: null };
        techJobIds = [...new Set((data ?? []).map((r) => r.job_id as string))];
      }
      const range = scheduledRange(f);
      const run = (columns: string) => {
        let builder = supabase.from("jobs").select(columns, { count: "exact" });
        if (filter) builder = builder.or(filter);
        if (f.status) builder = builder.eq("status", f.status);
        if (f.priority) builder = builder.eq("priority", f.priority);
        if (techJobIds) builder = builder.in("id", techJobIds.length ? techJobIds : [NO_JOB]);
        if (range.gte) builder = builder.gte("scheduled_start", range.gte);
        if (range.lt) builder = builder.lt("scheduled_start", range.lt);
        return builder.order("created_at", { ascending: false }).range(from, from + PAGE_SIZE - 1);
      };
      const result = await run(LIST_COLUMNS);
      return result.error?.code === "42703" ? run(BASE_COLUMNS) : result;
    },
    [supabase]
  );

  const loadStages = useCallback(
    async (jobIds: string[]) => {
      if (jobIds.length === 0) return;
      const { data, error: stageError } = await supabase
        .from("job_stage_notes")
        .select("job_id, stage, created_at")
        .in("job_id", jobIds)
        .order("created_at", { ascending: false });
      if (stageError) return; // Non-fatal — the list still works without stage badges.
      setCurrentStageByJob((prev) => latestStageByJob(data ?? [], new Map(prev)));
    },
    [supabase]
  );

  // First page — reruns when the filters (or the debounced search) change.
  useEffect(() => {
    if (skipInitialFetch.current && jobFiltersQuery(filters) === "") {
      skipInitialFetch.current = false;
      return;
    }
    skipInitialFetch.current = false;
    let cancelled = false;
    async function load() {
      setError(null);
      setFetching(true);
      const { data, error: listError, count } = await fetchPage(filters, 0);
      if (cancelled) return;
      setFetching(false);
      if (listError) {
        setError(userMessage(listError));
        return;
      }
      setJobs(data ?? []);
      setTotal(count ?? null);
      void loadStages((data ?? []).map((j: any) => j.id));
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [filters, fetchPage, loadStages]);

  async function loadMore() {
    if (!jobs || loadingMore) return;
    setLoadingMore(true);
    const { data, error: moreError } = await fetchPage(filters, jobs.length);
    setLoadingMore(false);
    if (moreError) {
      setError(userMessage(moreError));
      return;
    }
    setJobs([...jobs, ...(data ?? [])]);
    void loadStages((data ?? []).map((j: any) => j.id));
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Run one change per ticked job, five at a time, and say how it went.
  async function runBulk(
    confirmText: string,
    opts: { confirmLabel: string; destructive?: boolean },
    one: (id: string) => Promise<BulkResult>,
    after: (changed: Set<string>) => void
  ) {
    const ids = [...selected];
    if (ids.length === 0 || bulkBusy) return;
    const ok = await confirmDialog(confirmFromText(confirmText, { cancelLabel: "Back", ...opts }));
    if (!ok) return;
    setBulkBusy(true);
    const results: BulkResult[] = [];
    const changed = new Set<string>();
    for (let i = 0; i < ids.length; i += 5) {
      const batch = ids.slice(i, i + 5);
      const out = await Promise.all(batch.map((id) => one(id).catch((): BulkResult => ({ ok: false }))));
      out.forEach((r, k) => {
        if (r.ok) changed.add(batch[k]);
        results.push(r);
      });
    }
    after(changed);
    setSelected((prev) => new Set([...prev].filter((id) => !changed.has(id))));
    setBulkBusy(false);
    const { tone, text } = summariseBulk(results);
    toast[tone](text);
  }

  // Status / priority: the same write and Google push as a job's own Status card.
  function applyBulk(field: "status" | "priority", value: string, label: string) {
    const cancelling = field === "status" && value === "cancelled";
    void runBulk(
      bulkConfirmText(selected.size, field, label),
      { confirmLabel: cancelling ? "Cancel jobs" : "Change", destructive: cancelling },
      async (id) => {
        const r = await applyScheduleChange(supabase as unknown as ScheduleWriteClient, id, { [field]: value });
        return r.ok ? { ok: true, calendarSynced: r.calendarSynced } : { ok: false };
      },
      (changed) => setJobs((prev) => (prev ?? []).map((j) => (changed.has(j.id) ? { ...j, [field]: value } : j)))
    );
  }

  // Add a technician to each job's crew — the same set_job_assignments write
  // as the new-job page; the crew becomes bookings (0079) and they're notified
  // (0077). Everyone already on the crew stays.
  function addTechnician(staffId: string) {
    const name = staffName.get(staffId) ?? "this technician";
    const n = selected.size;
    void runBulk(
      `Add ${name} to ${n} job${n === 1 ? "" : "s"}?\nThey join each job's crew, get a booking in the job's scheduled time, and are notified. Everyone already on the crew stays.`,
      { confirmLabel: "Add" },
      async (id) => {
        const { data, error: crewError } = await supabase.from("job_assignments").select("staff_id").eq("job_id", id);
        if (crewError) return { ok: false };
        const crew = crewWith((data ?? []).map((r) => r.staff_id as string), staffId);
        const r = await setJobAssignments(supabase as unknown as ScheduleWriteClient, id, crew);
        if (!r.ok) return { ok: false };
        return { ok: true, calendarSynced: await pushJobToCalendar(id) };
      },
      () => {}
    );
  }

  function exportSelected() {
    const rows = (jobs ?? []).filter((j) => selected.has(j.id));
    if (rows.length === 0) return;
    const csv = jobsCsv(rows, (iso) => formatDate(iso, { day: "numeric", month: "short", year: "numeric" }), canCreate);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `jobs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const hasMore = jobs !== null && total !== null && jobs.length < total;
  const anyFilter = filters.q !== "" || hasPickedFilters(filters);

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Jobs</h1>
          <p className="text-slate-500 text-sm mt-1">
            {total === null || fetching ? "\u00a0" : anyFilter ? `${total} matching job${total === 1 ? "" : "s"}` : `${total} jobs`}
          </p>
        </div>
        {canCreate && (
          <Link href="/dashboard/jobs/new">
            <Button className="gap-2">
              <Plus className="w-4 h-4" />
              New Job
            </Button>
          </Link>
        )}
      </div>

      {/* Search + filters, in the URL. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search jobs by number, title, customer, or address..."
            className="pl-8 pr-8"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <select aria-label="Filter by status" className={selectClass} value={filters.status} onChange={(e) => pick("status", e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <select aria-label="Filter by priority" className={selectClass} value={filters.priority} onChange={(e) => pick("priority", e.target.value)}>
          <option value="">All priorities</option>
          {BULK_PRIORITIES.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {canCreate && (
          <>
            <select aria-label="Filter by technician" className={selectClass} value={filters.tech} onChange={(e) => pick("tech", e.target.value)}>
              <option value="">All technicians</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <span className="flex items-center gap-1 text-sm text-slate-500">
              Scheduled
              <Input type="date" aria-label="Scheduled from" className="h-9 w-[9.5rem]" value={filters.from} onChange={(e) => pick("from", e.target.value)} />
              <span aria-hidden>–</span>
              <Input type="date" aria-label="Scheduled to" className="h-9 w-[9.5rem]" value={filters.to} onChange={(e) => pick("to", e.target.value)} />
            </span>
          </>
        )}
        {anyFilter && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="gap-1 text-slate-500">
            <X className="w-3.5 h-3.5" />
            Clear filters
          </Button>
        )}
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">Couldn&apos;t load jobs: {error}</div>
      ) : (
        <Card>
          <CardContent className="p-0">
            {fetching || jobs === null ? (
              <SkeletonRows rows={8} selectable={canBulk} />
            ) : jobs.length === 0 ? (
              anyFilter ? (
                <EmptyState
                  icon={Briefcase}
                  title="No jobs match these filters"
                  hint="Try fewer filters or a wider date range."
                  action={
                    <Button variant="outline" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={Briefcase}
                  title="No jobs yet"
                  hint={canCreate ? "Create a job, or turn an accepted quote into one." : undefined}
                  action={canCreate ? { href: "/dashboard/jobs/new", label: "New job" } : undefined}
                />
              )
            ) : (
              <div className="divide-y">
                {canBulk && (
                  <label className="flex items-center gap-3 px-6 py-2 text-xs text-slate-500 bg-slate-50/60">
                    <input
                      type="checkbox"
                      className="size-4 accent-blue-600"
                      checked={jobs.length > 0 && jobs.every((j) => selected.has(j.id))}
                      onChange={(e) => setSelected(e.target.checked ? new Set(jobs.map((j) => j.id)) : new Set())}
                      aria-label="Select all jobs shown"
                    />
                    Select all shown ({jobs.length})
                  </label>
                )}
                {jobs.map((job: any) => (
                  <div key={job.id} className={`flex items-center ${selected.has(job.id) ? "bg-blue-50/60" : ""}`}>
                    {canBulk && (
                      <input
                        type="checkbox"
                        className="ml-6 size-4 shrink-0 accent-blue-600"
                        checked={selected.has(job.id)}
                        onChange={() => toggle(job.id)}
                        aria-label={`Select job ${job.job_number}`}
                      />
                    )}
                    <Link
                      prefetch={false}
                      href={`/dashboard/jobs/${job.id}`}
                      className={`flex flex-1 min-w-0 items-center justify-between py-4 hover:bg-slate-50 transition-colors group ${canBulk ? "pl-3 pr-6" : "px-6"}`}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                          #{job.job_number} — {job.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 truncate">
                          {job.customers?.name ?? "No customer"}
                          {/* Dates are office-only: technicians look jobs up for plans,
                              not other people's schedules (Justin, 16 Nov 2026). */}
                          {canCreate && job.scheduled_start
                            ? ` · ${job.schedule_daily ? formatScheduleDates(job) : formatDate(job.scheduled_start)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 ml-4 flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobPriorityColors[job.priority] ?? ""}`}>
                          {job.priority}
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobStatusColors[job.status] ?? ""}`}>
                          {job.status?.replace("_", " ")}
                        </span>
                        {job.todo_listed_at && (
                          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-indigo-100 text-indigo-700" title="On the office's Unscheduled list">
                            Unscheduled
                          </span>
                        )}
                        {currentStageByJob.get(job.id) && (
                          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-cyan-100 text-cyan-800">
                            {getJobStageLabel(currentStageByJob.get(job.id)!.stage)}
                          </span>
                        )}
                      </div>
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canBulk && selected.size > 0 && (
        <div
          role="region"
          aria-label="Bulk actions"
          className="sticky bottom-4 z-10 mx-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-lg"
        >
          <span className="text-sm font-medium text-slate-800">{selected.size} selected</span>
          <select
            aria-label="Set status"
            className={selectClass}
            value=""
            disabled={bulkBusy}
            onChange={(e) => {
              const opt = BULK_STATUSES.find((o) => o.value === e.target.value);
              if (opt) applyBulk("status", opt.value, opt.label);
            }}
          >
            <option value="" disabled>Set status…</option>
            {BULK_STATUSES.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <select
            aria-label="Set priority"
            className={selectClass}
            value=""
            disabled={bulkBusy}
            onChange={(e) => {
              const opt = BULK_PRIORITIES.find((o) => o.value === e.target.value);
              if (opt) applyBulk("priority", opt.value, opt.label);
            }}
          >
            <option value="" disabled>Set priority…</option>
            {BULK_PRIORITIES.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {staff.length > 0 && (
            <select
              aria-label="Add technician"
              className={selectClass}
              value=""
              disabled={bulkBusy}
              onChange={(e) => e.target.value && addTechnician(e.target.value)}
            >
              <option value="" disabled>Add technician…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
          <Button variant="outline" size="sm" className="gap-1" onClick={exportSelected} disabled={bulkBusy}>
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={bulkBusy}>
            {bulkBusy ? "Saving…" : "Clear"}
          </Button>
        </div>
      )}

      {hasMore && !fetching && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? "Loading..." : `Load more (${(total ?? 0) - (jobs?.length ?? 0)} more)`}
          </Button>
        </div>
      )}
    </div>
  );
}
