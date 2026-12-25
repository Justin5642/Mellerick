"use client";

import { parseSchedulePrefill, type SchedulePrefill } from "@/lib/schedule-existing-job";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isJobViewOnly, VIEW_ONLY_TABS } from "@/lib/job-view-only";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Briefcase, FileText, Image, List, MessageSquare, PenLine, ClipboardList, Clock, Receipt, GitPullRequestArrow, DollarSign, Truck, TrendingUp, Trash2, CalendarClock, Construction, Copy, FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { JobOverview } from "./job-overview";
import { SentBackBanner } from "./sent-back-banner";
import { JobHoursScoreboard } from "./job-hours-scoreboard";
import { JobTodoControl } from "./job-todo-control";
import { linkableCosts } from "./variation-costs";
import { sumAllocatedHours } from "@/lib/hours-scoreboard";
import { summariseBookings, type JobBookingWithNames } from "@/lib/bookings";
import { notAttendedBookings } from "@/lib/booking-attendance";
import { bookingsForScheduleDialog, costCentersFromPurchaseOrders } from "@/lib/schedule-dialog-data";
import { bookingsNeedingReassignment, NEEDS_REASSIGNING, type ScheduleLeave } from "@/lib/staff-leave";
import { dateKeyInBusinessTZ } from "@/lib/date";
import { closedJobScheduleMessage, isJobClosedForScheduling } from "@/lib/job-schedulable";

// Overview is the default tab, so it ships in the page bundle. Every other
// tab is its own chunk, fetched the first time it is shown — Base UI only
// mounts the active panel, so an unopened tab costs nothing. SSR stays on so
// a `?tab=` deep link still renders that tab in the server HTML.
function TabLoading() {
  return <div className="p-6 text-sm text-slate-400">Loading...</div>;
}
const JobDocuments = dynamic(() => import("./job-documents").then((m) => m.JobDocuments), { loading: TabLoading });
const JobPhotos = dynamic(() => import("./job-photos").then((m) => m.JobPhotos), { loading: TabLoading });
const JobLineItems = dynamic(() => import("./job-line-items").then((m) => m.JobLineItems), { loading: TabLoading });
const JobNotes = dynamic(() => import("./job-notes").then((m) => m.JobNotes), { loading: TabLoading });
const JobSignature = dynamic(() => import("./job-signature").then((m) => m.JobSignature), { loading: TabLoading });
const JobLedger = dynamic(() => import("./job-ledger").then((m) => m.JobLedger), { loading: TabLoading });
const JobInvoices = dynamic(() => import("./job-invoices").then((m) => m.JobInvoices), { loading: TabLoading });
const JobPO = dynamic(() => import("./job-po").then((m) => m.JobPO), { loading: TabLoading });
const JobMistakes = dynamic(() => import("./job-mistakes").then((m) => m.JobMistakes), { loading: TabLoading });
const CrewMistakes = dynamic(() => import("./crew-mistakes").then((m) => m.CrewMistakes), { ssr: false });
const JobTime = dynamic(() => import("./job-time").then((m) => m.JobTime), { loading: TabLoading });
const JobVariations = dynamic(() => import("./job-variations").then((m) => m.JobVariations), { loading: TabLoading });
const JobExpenses = dynamic(() => import("./job-expenses").then((m) => m.JobExpenses), { loading: TabLoading });
const JobEquipment = dynamic(() => import("./job-equipment").then((m) => m.JobEquipment), { loading: TabLoading });
const JobDayWorks = dynamic(() => import("./job-day-works").then((m) => m.JobDayWorks), { loading: TabLoading });
const JobProfitability = dynamic(() => import("./job-profitability").then((m) => m.JobProfitability), { loading: TabLoading });
const JobSupplierBills = dynamic(() => import("./job-supplier-bills").then((m) => m.JobSupplierBills), { loading: TabLoading });
// Dialogs opened from the header (Phase 4, Dec 2026): fetched and mounted the
// first time they are opened, like the Schedule dialog below.
const DeleteJobDialog = dynamic(() => import("./delete-job-dialog").then((m) => m.DeleteJobDialog), { ssr: false });
const CopyJobDialog = dynamic(() => import("./copy-job-dialog").then((m) => m.CopyJobDialog), { ssr: false });
const SaveTemplateDialog = dynamic(() => import("./save-template-dialog").then((m) => m.SaveTemplateDialog), { ssr: false });
// The schedule wizard is mounted on first open (it re-seeds itself on every
// open anyway), so its code is only fetched when someone clicks Schedule Job.
const ScheduleJobDialog = dynamic(() => import("./schedule-job-dialog").then((m) => m.ScheduleJobDialog), { ssr: false });
import { jobStatusColors, jobPriorityColors } from "@/lib/badge-colors";
import { getCurrentStageNote, getJobStageLabel } from "@/lib/job-stages";
import { parseSetup } from "@/lib/job-setup-steps";
import { JobSetupChecklist } from "./job-setup-checklist";

// Kept in sync with the `value`s in the TabsTrigger list below — used to
// validate a `?tab=` query param (e.g. from the Approvals page's "Price &
// review" link) before trusting it as the initial active tab.
// The job page's money tabs, grouped after the field tabs for office/admin.
const MONEY_TABS = new Set(["po", "bills", "invoices", "expenses", "items", "costing"]);

const TAB_VALUES = ["overview", "po", "bills", "time", "variations", "expenses", "equipment", "dayworks", "costing", "documents", "photos", "items", "notes", "signature"];

// Reference catalogs (pricing items, variation types, equipment) are only
// read by one or two tabs, so the server page no longer loads them up front.
// This fetches one the first time a tab that needs it is shown, through the
// browser client — same session, same RLS, same query the server ran — and
// keeps it for the life of the page so switching tabs doesn't refetch.
// null = not loaded yet. A failed read resolves to [] exactly as the
// server's `data ?? []` did.
function useCatalogOnFirstUse<T>(wanted: boolean, load: () => PromiseLike<{ data: T[] | null }>): T[] | null {
  const [rows, setRows] = useState<T[] | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (!wanted || started.current) return;
    started.current = true;
    load().then(
      ({ data }) => setRows(data ?? []),
      () => setRows([])
    );
    // load is a fresh closure each render; `wanted` flipping is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  return rows;
}

interface Props {
  job: any;
  currentUserId: string;
  photos: any[];
  documents: any[];
  notes: any[];
  stageNotes: any[];
  lineItems: any[];
  staff: any[];
  purchaseOrders: any[];
  vendorOrders: any[];
  timeEntries: any[];
  variations: any[];
  expenses: any[];
  equipmentUsage: any[];
  isAdmin: boolean;
  // office or admin — may hide documents from technicians (Office only).
  isOffice: boolean;
  // Technicians only: allocated hours from the money-free purchase_orders_public
  // view, for the Overview Hours Scoreboard. Always 0/null for office/admin.
  techAllocatedHours: number;
  techAllocatedHoursError: string | null;
  staffCostProfiles: any[];
  jobInvoices: any[];
  minMarginPct: number;
  currentAssignedIds: string[];
  /** The job's bookings (each technician's own time and cost centre). */
  bookings: JobBookingWithNames[];
  /** False when job_bookings is not in this database yet (0079). */
  bookingsReady: boolean;
  bookingsError: string | null;
  /** Staff leave from today (0112 — a draft, not applied yet) — flags bookings on someone's leave day. */
  leave?: ScheduleLeave[];
  /** A technician on a job they are not on: no schedule shown at all. */
  hideSchedule?: boolean;
}

export function JobDetailClient({ job, currentUserId, photos: initialPhotos, documents: initialDocuments, notes: initialNotes, stageNotes: initialStageNotes, lineItems: initialLineItems, staff, purchaseOrders: initialPOs, vendorOrders: initialVendorOrders, timeEntries: initialTimeEntries, variations: initialVariations, expenses: initialExpenses, equipmentUsage: initialEquipmentUsage, isAdmin, isOffice, techAllocatedHours, techAllocatedHoursError, staffCostProfiles, jobInvoices, minMarginPct, currentAssignedIds, bookings: loadedBookings, bookingsReady, bookingsError, leave, hideSchedule = false }: Props) {
  // Deep-links like /dashboard/jobs/[id]?tab=variations&variation=[id]
  // (used by the Approvals page's "Price & review" link) land here — read
  // them once on mount so the right tab opens and the right variation is
  // highlighted, instead of always defaulting to Overview.
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  // The PO tab (PO values, cost-centre amounts, vendor orders) is office/admin
  // only — a technician deep-linked to ?tab=po lands on Overview instead.
  const [activeTab, setActiveTab] = useState(
    requestedTab && TAB_VALUES.includes(requestedTab) && (isOffice || requestedTab !== "po") ? requestedTab : "overview"
  );
  // A technician on a job they are not assigned to (e.g. opened from the Jobs
  // list) may look but not change anything. The database refuses their writes
  // (migration 0074), so the page stops offering them, as the mobile app does.
  const viewOnly = isJobViewOnly(isOffice, currentAssignedIds, currentUserId);
  const shownTab = viewOnly && !VIEW_ONLY_TABS.includes(activeTab) ? "overview" : activeTab;
  const highlightVariationId = searchParams.get("variation");
  // `?setup=po,crew,cost_centre` — what New Job couldn't save (lib/job-setup-steps.ts).
  // Office/admin only; read once.
  const [setupPlan] = useState(() => (isOffice ? parseSetup((k) => searchParams.get(k)) : { steps: [], crewIds: [], costCentreId: null }));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  // Each header dialog is mounted the first time it opens (its code is a
  // separate chunk) and stays mounted so it can animate closed.
  const [dialogsMounted, setDialogsMounted] = useState({ delete: false, copy: false, template: false });
  useEffect(() => {
    if (deleteOpen || copyOpen || templateOpen) {
      setDialogsMounted((m) => ({ delete: m.delete || deleteOpen, copy: m.copy || copyOpen, template: m.template || templateOpen }));
    }
  }, [deleteOpen, copyOpen, templateOpen]);
  // `?schedule=1` (the Schedule page's To-do list "Schedule" action) opens the
  // schedule wizard straight away. Office/admin only — the same people that
  // list reaches; a technician following the link just gets the job page.
  //
  // Bookings are written by office/admin only (RLS on job_bookings), so the
  // Schedule button is theirs too: a technician sees the bookings on the
  // Overview but cannot change them.
  //
  // A completed or cancelled job is not on the schedule board, so a booking
  // on it would be saved and never seen: the button is disabled and says so.
  const jobClosed = isJobClosedForScheduling(job.status);
  const autoOpenSchedule = isOffice && !jobClosed && searchParams.get("schedule") === "1";
  const [scheduleOpen, setScheduleOpen] = useState(autoOpenSchedule);
  const [scheduleMounted, setScheduleMounted] = useState(autoOpenSchedule);
  // `&tech=&day=` — the board's "Schedule an existing job" on a technician's
  // day: the dialog opens with a row for them on that day. Used once; a later
  // opening of the dialog starts from the saved bookings as usual.
  const [schedulePrefill, setSchedulePrefill] = useState<SchedulePrefill | null>(() =>
    autoOpenSchedule ? parseSchedulePrefill(searchParams.get("tech"), searchParams.get("day"), staff.map((s) => s.id)) : null
  );
  // Drop the param once honoured, so a reload or Back doesn't reopen the wizard.
  useEffect(() => {
    if (!autoOpenSchedule) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("schedule");
    url.searchParams.delete("tech");
    url.searchParams.delete("day");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [autoOpenSchedule]);

  const [photos, setPhotos] = useState(initialPhotos);
  const [documents, setDocuments] = useState(initialDocuments);
  const [notes, setNotes] = useState(initialNotes);
  const [stageNotes, setStageNotes] = useState(initialStageNotes);
  // Most recent stage note across all stages — "where the last person left
  // off" — shown as a header badge so it's visible without opening the Notes
  // tab. Distinct from job.status (whole-job lifecycle) and job.priority.
  const currentStageNote = getCurrentStageNote(stageNotes);
  const [lineItems, setLineItems] = useState(initialLineItems);
  const [purchaseOrders, setPurchaseOrders] = useState(initialPOs);
  const [vendorOrders, setVendorOrders] = useState(initialVendorOrders);
  const [timeEntries, setTimeEntries] = useState(initialTimeEntries);
  const [variations, setVariations] = useState(initialVariations);
  const [expenses, setExpenses] = useState(initialExpenses);
  const [equipmentUsage, setEquipmentUsage] = useState(initialEquipmentUsage);

  const pricingItems = useCatalogOnFirstUse<any>(activeTab === "items", () =>
    createClient().from("pricing_items").select("*").eq("is_active", true).order("category").order("name")
  );
  // Technicians read the rate-stripped view (0028); the priced table returns
  // nothing for them.
  const canPriceVariations = isAdmin || isOffice;
  const variationTypes = useCatalogOnFirstUse<any>(activeTab === "variations", () =>
    canPriceVariations
      ? createClient().from("variation_types").select("*").eq("is_active", true).order("name")
      : createClient().from("variation_types_public").select("*").eq("is_active", true).order("name")
  );
  // Equipment names and $/hour are part of what the Equipment and Costing
  // tabs draw (not just a picker), so those two tabs wait for it rather than
  // briefly showing "Unknown equipment" or an understated cost.
  //
  // Loaded through /api/fleet/rates so plant is costed at its ACTUAL rate from
  // logged Fleet costs (lib/fleet-costs.ts) — the same rate the job-margins
  // report uses. If that route fails, the plain table read still works and
  // costs at the estimate, as before.
  const equipmentOptions = useCatalogOnFirstUse<any>(activeTab === "equipment" || (isAdmin && activeTab === "costing") || ((isAdmin || isOffice) && activeTab === "variations"), async () => {
    try {
      const res = await fetch("/api/fleet/rates");
      if (res.ok) return { data: (await res.json()).equipment ?? [] };
    } catch {
      // fall through to the direct read
    }
    return createClient().from("equipment").select("*").eq("is_active", true).order("name");
  });
  // Only "work" entries count against the allocated-hours budget — travel
  // time between jobs is tracked separately and shouldn't eat into it.
  // Nor does time against a variation (0120 (draft)) — it is priced on the variation —
  // nor extra work time (0144 (draft)).
  const totalHoursLogged = timeEntries
    .filter((e: any) => e.entry_type !== "travel" && !e.variation_id && !e.extra_work_id)
    .reduce((sum: number, e: any) => sum + (e.hours ? Number(e.hours) : 0), 0);

  // Flat list of every cost centre (stage) across all POs on this job, so
  // Expenses and Time can tag against them and the PO tab can show actual
  // spend/hours per stage instead of just per job.
  const costCenters = costCentersFromPurchaseOrders(purchaseOrders);
  // A cost centre added to the job from the Schedule dialog's picker (a $0
  // line, 19 Nov 2026): re-read the POs so every tab sees the new line.
  const refreshPurchaseOrders = async () => {
    const { data } = await createClient().from("purchase_orders").select("*, po_cost_centers(*)").eq("job_id", job.id).order("created_at");
    if (data) setPurchaseOrders(data);
  };

  // The bookings shown in the header, on Overview and in the Schedule
  // dialog. Without the bookings table (0079 yet)
  // they are derived from the job's own window and crew — what the
  // migration's conversion would create — and are read-only.
  // Memoised so the dialog (which re-seeds when this list changes) is not
  // handed a fresh array on every render.
  const bookings: JobBookingWithNames[] = useMemo(
    () => bookingsForScheduleDialog({ bookingsReady, loaded: loadedBookings, job, crew: currentAssignedIds, staff, purchaseOrders }),
    [bookingsReady, loadedBookings, job, currentAssignedIds, staff, purchaseOrders],
  );
  const scheduleSummary = summariseBookings(bookings);
  // "Not attended" (27 Nov 2026, lib/booking-attendance.ts) — office/admin
  // only: a past booking nobody clocked on to, from this job's own time
  // entries (the page holds all of them, so the window is the whole history).
  const notAttendedIds = useMemo(
    () =>
      isOffice
        ? new Set(
            notAttendedBookings(bookings, () => job.status, timeEntries, { todayKey: dateKeyInBusinessTZ(new Date()), fromKey: "0000-01-01" }).map(
              (n) => n.bookingId,
            ),
          )
        : undefined,
    [isOffice, bookings, job.status, timeEntries],
  );
  // Bookings on a day their technician is on leave, from today on.
  const leaveClashes = useMemo(
    () => bookingsNeedingReassignment(bookings, leave ?? [], dateKeyInBusinessTZ(new Date())),
    [bookings, leave],
  );
  const openSchedule = () => {
    setScheduleMounted(true);
    setScheduleOpen(true);
  };

  const unbilledVariations = variations.filter(
    (v: any) => (v.status === "approved" || v.status === "auto_approved") && !v.invoice_id
  );
  const unbilledVariationsTotal = unbilledVariations.reduce((sum: number, v: any) => sum + (Number(v.total_amount) || 0), 0);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="bg-white border-b px-6 py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <Link href="/dashboard/jobs">
              <Button variant="ghost" size="sm" className="gap-1.5 text-slate-500 mt-0.5">
                <ArrowLeft className="w-4 h-4" /> Back
              </Button>
            </Link>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold text-slate-900">#{job.job_number} — {job.title}</h1>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobStatusColors[job.status]}`}>
                  {job.status.replace("_", " ")}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${jobPriorityColors[job.priority]}`}>
                  {job.priority}
                </span>
                {currentStageNote && (
                  <span
                    className="text-xs px-2 py-0.5 rounded-full font-medium bg-cyan-100 text-cyan-800"
                    title={`Last stage note: ${currentStageNote.content}`}
                  >
                    Stage: {getJobStageLabel(currentStageNote.stage)}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-500 mt-0.5">
                {job.customers?.name}
                {job.sites ? ` · ${job.sites.name}, ${job.sites.suburb}` : ""}
                {""}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                {/* Who is booked and over which days, from the bookings:
                    "Dave · Mon 19 – Tue 20 Oct, 7:00–15:30 daily", or
                    "Dave, Sam · Mon 19 – Thu 22 Oct (3 bookings)". The
                    Overview lists each booking. */}
                {hideSchedule ? null : scheduleSummary ?? "Not scheduled"}
              </p>
              {!hideSchedule && leaveClashes.size > 0 && (
                <p className="mt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab("overview")}
                    className="inline-block rounded bg-rose-600 px-1.5 py-0.5 text-xs font-bold text-white"
                    title="A technician booked on this job is on leave that day"
                  >
                    {NEEDS_REASSIGNING}
                    {leaveClashes.size > 1 ? ` (${leaveClashes.size} bookings)` : ""}
                  </button>
                </p>
              )}
              {isOffice && jobClosed && (
                <p className="text-xs text-amber-700 mt-1 max-w-xl" role="note">
                  {closedJobScheduleMessage(job.status)}{" "}
                  <button type="button" className="underline font-medium" onClick={() => setActiveTab("overview")}>
                    Change the status on Overview
                  </button>
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* To-do list (office/admin). Absent key = the jobs columns are not
                in this database yet, so the control stays hidden rather than
                offering a write that would fail. */}
            {isOffice && "todo_listed_at" in job && (
              <JobTodoControl
                jobId={job.id}
                currentUserId={currentUserId}
                status={job.status}
                todoListedAt={job.todo_listed_at}
                estimatedHours={job.estimated_hours}
                poAllocatedHours={sumAllocatedHours(purchaseOrders)}
              />
            )}
            {isOffice && (
              <Button
                size="sm"
                className="gap-1.5"
                onClick={openSchedule}
                disabled={jobClosed}
                title={jobClosed ? closedJobScheduleMessage(job.status) : undefined}
              >
                <CalendarClock className="w-4 h-4" />
                Schedule Job
              </Button>
            )}
            {canPriceVariations && unbilledVariations.length > 0 && (
              <span
                className="text-xs font-medium px-2.5 py-1 rounded-full bg-orange-100 text-orange-700"
                title="Approved variations not yet added to an invoice"
              >
                {unbilledVariations.length} unbilled variation{unbilledVariations.length === 1 ? "" : "s"} · ${unbilledVariationsTotal.toFixed(2)}
              </span>
            )}
            {job.ready_to_invoice && (
              <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-700">
                Awaiting Invoice
              </span>
            )}
            {isOffice && (
              <Button variant="ghost" size="sm" className="gap-1.5 text-slate-500" onClick={() => setCopyOpen(true)} title="New job using this one as a template">
                <Copy className="w-4 h-4" />Copy job
              </Button>
            )}
            {isOffice && (
              <Button variant="ghost" size="sm" className="gap-1.5 text-slate-500" onClick={() => setTemplateOpen(true)} title="Keep this job's shape for New Job">
                <ClipboardList className="w-4 h-4" />Save as template
              </Button>
            )}
            {isAdmin && (
              <Button
                variant="ghost" size="sm"
                className="gap-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50"
                onClick={() => setDeleteOpen(true)}
              >
                <Trash2 className="w-4 h-4" />Delete
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex-1 overflow-hidden">
        {viewOnly && (
          <div className="mx-6 mt-4 rounded-md bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700">
            View only — you&apos;re not assigned to this job.
          </div>
        )}
        {!viewOnly && <SentBackBanner job={job} className="mx-6 mt-4" />}
        {isOffice && setupPlan.steps.length > 0 && (
          <JobSetupChecklist
            jobId={job.id}
            plan={setupPlan}
            staff={staff}
            onOpenPoTab={() => setActiveTab("po")}
            onOpenSchedule={openSchedule}
          />
        )}
        <Tabs value={shownTab} onValueChange={(v) => setActiveTab(v ?? "overview")} className="h-full flex flex-col">
          <div className="bg-white border-b px-6 overflow-x-auto">
            <TabsList className="h-auto bg-transparent p-0 gap-0 flex w-max min-w-full">
              {(() => {
                const tabs = [
                  { value: "overview", label: "Overview", icon: Briefcase },
                  ...(isOffice ? [{ value: "po", label: "Purchase Orders", icon: ClipboardList }] : []),
                  ...(isOffice ? [{ value: "bills", label: "Supplier bills", icon: FileSpreadsheet }] : []),
                  ...(isOffice ? [{ value: "invoices", label: "Invoices", icon: Receipt }] : []),
                  { value: "time", label: "Time", icon: Clock },
                  { value: "variations", label: "Variations", icon: GitPullRequestArrow },
                  { value: "expenses", label: "Expenses", icon: DollarSign },
                  { value: "equipment", label: "Equipment", icon: Truck },
                  { value: "dayworks", label: "Day Works / Hire", icon: Construction },
                  ...(isAdmin ? [{ value: "costing", label: "Costing", icon: TrendingUp }] : []),
                  { value: "documents", label: "Documents", icon: FileText },
                  { value: "photos", label: "Photos", icon: Image },
                  { value: "items", label: "Line Items", icon: List },
                  { value: "notes", label: "Notes", icon: MessageSquare },
                  { value: "signature", label: "Signature", icon: PenLine },
                ].filter(({ value }) => !viewOnly || VIEW_ONLY_TABS.includes(value));
                // Office/admin: the field tabs, then the money tabs under a "Money"
                // divider (UX audit, Dec 2026). Technicians keep one row as before.
                const groups = isOffice
                  ? [
                      { label: "Field", tabs: tabs.filter((t) => !MONEY_TABS.has(t.value)) },
                      { label: "Money", tabs: tabs.filter((t) => MONEY_TABS.has(t.value)) },
                    ].filter((g) => g.tabs.length > 0)
                  : [{ label: null as string | null, tabs }];
                return groups.map((g) => [
                  g.label ? (
                    <span key={`group-${g.label}`} aria-hidden className="flex items-center self-stretch border-l border-slate-200 pl-3 pr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:border-l-0 first:pl-0">
                      {g.label}
                    </span>
                  ) : null,
                  ...g.tabs.map(({ value, label, icon: Icon }) => (
                    <TabsTrigger
                      key={value}
                      value={value}
                      className="flex items-center gap-1.5 px-4 py-3 rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:bg-transparent text-slate-500 text-sm font-medium transition-colors"
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </TabsTrigger>
                  )),
                ]);
              })()}
            </TabsList>
          </div>

          <div className="flex-1 overflow-y-auto">
            <TabsContent value="overview" className="m-0 h-full">
              {/* Technicians: hours-only scoreboard (no $), same placement as mobile. */}
              {!isOffice && !viewOnly && (techAllocatedHours > 0 || techAllocatedHoursError) && (
                <div className="px-6 pt-6">
                  <JobHoursScoreboard
                    jobId={job.id}
                    currentUserId={currentUserId}
                    allocatedHours={techAllocatedHours}
                    loadError={techAllocatedHoursError}
                    timeEntries={timeEntries}
                    overtimeReason={job.overtime_reason}
                    overtimeCategory={job.overtime_category}
                  />
                </div>
              )}
              <JobOverview
                job={job}
                readOnly={viewOnly}
                bookings={bookings}
                bookingsError={bookingsError}
                leaveClashes={leaveClashes}
                notAttendedIds={notAttendedIds}
                hideSchedule={hideSchedule}
                onEditSchedule={isOffice ? openSchedule : undefined}
                canEditSite={isOffice}
                canFlagMissed={isOffice}
              />
              {/* "Log mistake" for the crew on a job they're on (0119): no money. Office logs and costs on the PO tab. */}
              {!isOffice && !viewOnly && (
                <div className="px-6 pb-6 max-w-3xl">
                  <CrewMistakes jobId={job.id} />
                </div>
              )}
            </TabsContent>
            {isOffice && (
            <TabsContent value="po" className="m-0 h-full">
              <JobPO
                jobId={job.id}
                jobNumber={job.job_number}
                customerName={job.customers?.name ?? null}
                site={job.sites}
                pos={purchaseOrders}
                totalHoursLogged={totalHoursLogged}
                onUpdate={setPurchaseOrders}
                overtimeReason={job.overtime_reason}
                overtimeCategory={job.overtime_category}
                expenses={expenses}
                timeEntries={timeEntries}
                vendorOrders={vendorOrders}
                onVendorOrdersUpdate={setVendorOrders}
              />
              {/* Mistake costs: office and admin (this tab), never technicians. */}
              <div className="px-6 pb-6">
                <JobMistakes jobId={job.id} costCenters={costCenters} staff={staff} isAdmin={isAdmin} />
              </div>
            </TabsContent>
            )}
            {isOffice && (
              <TabsContent value="bills" className="m-0 h-full">
                {shownTab === "bills" && <JobSupplierBills jobId={job.id} />}
              </TabsContent>
            )}
            {isOffice && (
              <TabsContent value="invoices" className="m-0 h-full">
                <JobInvoices jobId={job.id} />
              </TabsContent>
            )}
            <TabsContent value="time" className="m-0 h-full">
              <JobTime jobId={job.id} currentUserId={currentUserId} timeEntries={timeEntries} site={job.sites} costCenters={costCenters} isAdmin={isAdmin} staff={staff} onUpdate={setTimeEntries} scheduledCostCenterId={job.scheduled_cost_center_id} canLinkMistakes={isOffice} isOffice={isOffice} variations={variations} />
            </TabsContent>
            <TabsContent value="variations" className="m-0 h-full">
              <JobVariations jobId={job.id} variations={variations} variationTypes={variationTypes} canPrice={canPriceVariations} currentUserId={currentUserId} onUpdate={setVariations} highlightVariationId={highlightVariationId} timeEntries={timeEntries} linkableCosts={canPriceVariations ? linkableCosts({ expenses, vendorOrders, equipmentUsage, equipmentName: (id) => equipmentOptions?.find((e: any) => e.id === id)?.name ?? null }) : []} />
            </TabsContent>
            <TabsContent value="expenses" className="m-0 h-full">
              <JobExpenses jobId={job.id} jobNumber={job.job_number} expenses={expenses} onUpdate={setExpenses} currentUserId={currentUserId} costCenters={costCenters} canLinkMistakes={isOffice} supplierInvoices={isOffice ? vendorOrders : []} />
            </TabsContent>
            <TabsContent value="equipment" className="m-0 h-full">
              {equipmentOptions ? (
                <JobEquipment jobId={job.id} usage={equipmentUsage} equipmentOptions={equipmentOptions} onUpdate={setEquipmentUsage} costCentres={costCenters} />
              ) : (
                <TabLoading />
              )}
            </TabsContent>
            <TabsContent value="dayworks" className="m-0 h-full">
              <JobDayWorks jobId={job.id} readOnly={viewOnly} />
            </TabsContent>
            {isAdmin && (
              <TabsContent value="costing" className="m-0 h-full">
                {equipmentOptions ? (
                  <>
                  <div className="p-6 pb-0 max-w-3xl">
                    <JobLedger
                      jobId={job.id}
                      purchaseOrders={purchaseOrders}
                      timeEntries={timeEntries}
                      expenses={expenses}
                      vendorOrders={vendorOrders}
                      equipmentUsage={equipmentUsage}
                      equipmentOptions={equipmentOptions}
                      staffCostProfiles={staffCostProfiles}
                      minMarginPct={minMarginPct}
                      variations={variations}
                    />
                  </div>
                  <JobProfitability
                    timeEntries={timeEntries}
                    staffCostProfiles={staffCostProfiles}
                    expenses={expenses}
                    equipmentUsage={equipmentUsage}
                    equipmentOptions={equipmentOptions}
                    invoices={jobInvoices}
                    jobItems={lineItems}
                    variations={variations}
                    minMarginPct={minMarginPct}
                  />
                  </>
                ) : (
                  <TabLoading />
                )}
              </TabsContent>
            )}
            <TabsContent value="documents" className="m-0 h-full">
              <JobDocuments jobId={job.id} documents={documents} onUpdate={setDocuments} currentUserId={currentUserId} isOffice={isOffice} readOnly={viewOnly} />
            </TabsContent>
            <TabsContent value="photos" className="m-0 h-full">
              <JobPhotos jobId={job.id} jobNumber={job.job_number} photos={photos} onUpdate={setPhotos} currentUserId={currentUserId} readOnly={viewOnly} />
            </TabsContent>
            <TabsContent value="items" className="m-0 h-full">
              <JobLineItems jobId={job.id} lineItems={lineItems} pricingItems={pricingItems} onUpdate={setLineItems} />
            </TabsContent>
            <TabsContent value="notes" className="m-0 h-full">
              <JobNotes
                jobId={job.id}
                notes={notes}
                onUpdate={setNotes}
                currentUserId={currentUserId}
                stageNotes={stageNotes}
                onUpdateStageNotes={setStageNotes}
                readOnly={viewOnly}
                canEditAll={isOffice}
              />
            </TabsContent>
            <TabsContent value="signature" className="m-0 h-full">
              <JobSignature
                jobId={job.id}
                currentUserId={currentUserId}
                existingSignature={job.completion_notes}
                voiceReportTranscript={job.voice_report_transcript}
                myBookings={bookings.filter((b) => b.staff_id === currentUserId)}
              />
            </TabsContent>
          </div>
        </Tabs>
      </div>

      {isOffice && dialogsMounted.copy && (
        <CopyJobDialog jobId={job.id} jobNumber={job.job_number} jobTitle={job.title} open={copyOpen} onOpenChange={setCopyOpen} />
      )}
      {isOffice && dialogsMounted.template && (
        <SaveTemplateDialog jobId={job.id} jobTitle={job.title} open={templateOpen} onOpenChange={setTemplateOpen} />
      )}

      {dialogsMounted.delete && (
        <DeleteJobDialog
          jobId={job.id}
          jobNumber={job.job_number}
          jobTitle={job.title}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}

      {scheduleMounted && (
        <ScheduleJobDialog
          open={scheduleOpen}
          onOpenChange={(next) => {
            setScheduleOpen(next);
            if (!next) setSchedulePrefill(null);
          }}
          prefill={schedulePrefill}
          jobId={job.id}
          jobNumber={job.job_number}
          jobStatus={job.status}
          staff={staff}
          currentUserId={currentUserId}
          costCenters={costCenters}
          scheduledCostCenterId={job.scheduled_cost_center_id ?? null}
          onCostCentreAdded={() => void refreshPurchaseOrders()}
          bookings={bookings}
          bookingsReady={bookingsReady}
          onReopen={() => setActiveTab("overview")}
        />
      )}
    </div>
  );
}
