"use client";

import { normalizeSiteContact, isMissingSiteContactColumn, SITE_CONTACT_NAME_MAX, SITE_CONTACT_PHONE_MAX } from "@/lib/site-contact";
import { useState, useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CUSTOMER_PO_MAX, normalizeCustomerPo } from "@/lib/customer-po";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ScheduleInput } from "@/lib/scheduling";
import { emptyScheduleInput, scheduleColumnsFromForm } from "@/lib/schedule-form";
import { CustomerPicker } from "@/components/customer-picker";
import { AddSiteDialog } from "@/components/site-add-dialog";
import { SitePicker } from "@/components/job/site-picker";
import { setJobAssignments, type ScheduleWriteClient } from "@/lib/schedule-dispatch";
import { setupQuery } from "@/lib/job-setup-steps";
import { cn } from "@/lib/utils";
import { ScheduleFields } from "@/components/job/schedule-fields";
import { BuilderPoLines, blankLine, type StageOption } from "@/components/job/builder-po-lines";
import { hasBuilderPo, isBlankLine, planBuilderPo, type BuilderPoLineInput, type CostCentreOption } from "@/lib/builder-po";
import { defaultBookingCostCentre, PICK_COST_CENTRE } from "@/lib/booking-cost-centre";
import { renderTitle, siteLabel, templateLinesToForm, type JobTemplate } from "@/lib/job-templates";
import { userMessage } from "@/lib/user-message";
import { useFormDraft } from "@/lib/use-form-draft";
import { DraftBanner } from "@/components/ui/draft-banner";
import { FieldError, firstErrorField, type FieldErrors } from "@/components/ui/field-error";

// The Site picker's first row, "+ Add new site", opens the "Add New Site"
// dialog over the form, instead of making staff go create the site somewhere
// else first. Works for a customer just made with the picker's "+ Add
// customer" too: that dialog saves the customer before selecting it.

export default function NewJobPage() {
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [staff, setStaff] = useState<any[]>([]);
  const [sites, setSites] = useState<any[]>([]);
  const [addSiteOpen, setAddSiteOpen] = useState(false);
  // Sites saved from the dialog → their customer, so a site list still
  // loading for that customer cannot drop the one just added.
  const addedSites = useRef(new Map<string, string>());

  // Lets links like the Customer detail page's "+ Add Job" button
  // (/dashboard/jobs/new?customer_id=...) preselect the customer instead of
  // making staff search for them again — same pattern already used by
  // quotes/new and invoices/new.
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const presetCustomer = params?.get("customer_id") ?? "";
  const blankForm = {
    title: "", description: "", customer_id: presetCustomer, site_id: "",
    status: "pending", priority: "normal", job_type: "service",
    notes: "", customer_po: "", site_contact_name: "", site_contact_phone: "",
  };
  const [form, setForm] = useState(blankForm);
  // Start date, end date, All day and daily times — the same inputs as the
  // Schedule Job wizard. A blank start date creates the job unscheduled.
  const [schedule, setSchedule] = useState<ScheduleInput>(emptyScheduleInput);
  // The crew, in the order picked: the first is the job's primary
  // (jobs.assigned_to). Justin, Nov 2026: jobs are often worked in pairs, so
  // the office can pick more than one technician here.
  const [assignees, setAssignees] = useState<string[]>([]);
  // The builder's PO value and its split by cost centre (Stage 2, 31 Oct
  // 2026): entered here once, it becomes the job's budget on the PO tab and
  // the crew can raise supplier orders against it straight away.
  const [poValue, setPoValue] = useState("");
  const [poLines, setPoLines] = useState<BuilderPoLineInput[]>([blankLine()]);
  const [costCentres, setCostCentres] = useState<CostCentreOption[]>([]);
  const [stages, setStages] = useState<StageOption[]>([]);
  const [costCentresFailed, setCostCentresFailed] = useState(false);
  // A scheduled job's bookings need a cost centre (19 Nov 2026). A COMPANY
  // cost centre here: the job's PO lines don't exist until it is saved. One
  // not on the PO split above is added to the job's PO at $0.
  const [bookingCostCentre, setBookingCostCentre] = useState<string | null>(null);
  // Job templates (0128 — drafted, 1 Dec 2026): a builder's repeat job shape. Office/
  // admin only — the list stays empty (and the picker hidden) for anyone else
  // or before 0128. The title follows the template's pattern ({site},
  // {customer}) until it is typed over.
  const [templates, setTemplates] = useState<JobTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [titlePattern, setTitlePattern] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  // Inline errors (UX review item 4): shown under the field that needs fixing,
  // and the first one is scrolled to, instead of a toast that disappears.
  const [errors, setErrors] = useState<FieldErrors>({});
  // Builder, supervisor & PO fields: most service calls don't use them, so they
  // sit behind one toggle — always open once anything in them is filled.
  const [builderOpen, setBuilderOpen] = useState(false);
  const builderFilled =
    !!(form.customer_po || form.site_contact_name || form.site_contact_phone || poValue.trim()) ||
    poLines.some((l) => !isBlankLine(l));
  const showBuilder = builderOpen || builderFilled;

  // Unsaved draft (lib/form-draft.ts): kept in this browser while the form is
  // filled in, offered back next time. Opened from a customer's "+ Add Job"
  // it is that customer's own draft, so it never brings back another one's.
  const draftValue = { form, schedule, assignees, poValue, poLines, bookingCostCentre, templateId, titlePattern };
  const draft = useFormDraft({
    key: presetCustomer ? `draft:new-job:customer:${presetCustomer}` : "draft:new-job",
    version: 1,
    value: draftValue,
    blank: {
      form: blankForm, schedule: emptyScheduleInput(), assignees: [] as string[], poValue: "",
      poLines: [blankLine()], bookingCostCentre: null as string | null, templateId: "", titlePattern: null as string | null,
    },
    onRestore: (d) => {
      setForm({ ...blankForm, ...d.form });
      setSchedule(d.schedule);
      setAssignees(d.assignees);
      setPoValue(d.poValue);
      setPoLines(d.poLines.length > 0 ? d.poLines : [blankLine()]);
      setBookingCostCentre(d.bookingCostCentre);
      setTemplateId(d.templateId);
      setTitlePattern(d.titlePattern);
    },
  });

  function startAgain() {
    draft.discard();
    setForm(blankForm);
    setSchedule(emptyScheduleInput());
    setAssignees([]);
    setPoValue("");
    setPoLines([blankLine()]);
    setBookingCostCentre(null);
    setTemplateId("");
    setTitlePattern(null);
    setErrors({});
  }

  function showErrors(next: FieldErrors) {
    setErrors(next);
    const first = firstErrorField(next, ["title", "customer_id", "schedule", "booking_cost_centre", "po"]);
    if (first === "po") setBuilderOpen(true);
    if (first) {
      // After the render that shows the message (and opens the PO section).
      requestAnimationFrame(() => {
        const el = document.getElementById(`field-${first}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.querySelector<HTMLElement>("input, button, textarea")?.focus({ preventScroll: true });
      });
    }
    toast.error("Check the highlighted fields.");
  }

  function clearError(field: string) {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  const splitCentreIds = [...new Set(poLines.filter((l) => !isBlankLine(l) && l.costCentreId).map((l) => l.costCentreId))];
  const scheduled = !!schedule.startDateKey;
  const bookingCostCentreShown = bookingCostCentre ?? defaultBookingCostCentre({ lines: splitCentreIds.map((id) => ({ id })) });

  useEffect(() => {
    async function load() {
      const [{ data: s }, { data: c, error: cError }, { data: t }] = await Promise.all([
        supabase.from("profiles").select("id, full_name, role").eq("is_active", true).order("full_name"),
        supabase.from("cost_centres").select("id, name").eq("is_active", true).order("sort_order"),
        supabase.from("cost_center_templates").select("name, cost_centre_id").eq("is_active", true).order("sort_order"),
      ]);
      setStaff(s ?? []);
      if (cError) console.error("cost centres load failed:", cError);
      setCostCentresFailed(!!cError);
      setCostCentres((c as CostCentreOption[]) ?? []);
      setStages((t as StageOption[]) ?? []);
    }
    load();
    fetch("/api/job-templates?active=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setTemplates(d?.ready ? (d.templates as JobTemplate[]) : []))
      .catch(() => setTemplates([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!titlePattern?.toLowerCase().includes("{customer}") || !form.customer_id) {
      setCustomerName("");
      return;
    }
    supabase
      .from("customers")
      .select("name, company")
      .eq("id", form.customer_id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setCustomerName(data ? (data.company?.trim() || data.name || "") : "");
      });
    return () => { cancelled = true; };
  }, [titlePattern, form.customer_id]);

  useEffect(() => {
    if (titlePattern === null) return;
    const site = sites.find((s) => s.id === form.site_id);
    setForm((prev) => ({ ...prev, title: renderTitle(titlePattern, { site: siteLabel(site), customer: customerName }) }));
  }, [titlePattern, form.site_id, sites, customerName]);

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    setTemplateId(id);
    if (!t) return;
    setForm((prev) => ({
      ...prev,
      customer_id: t.customerId ?? prev.customer_id,
      site_id: t.customerId && t.customerId !== prev.customer_id ? "" : prev.site_id,
      job_type: t.jobType ?? prev.job_type,
      priority: t.priority ?? prev.priority,
      description: t.description ?? prev.description,
    }));
    setTitlePattern(t.titlePattern || null);
    if (t.lines.length > 0) setPoLines(templateLinesToForm(t.lines));
    toast.success(`Filled from "${t.name}" — pick the site and dates.`);
  }

  useEffect(() => {
    // A slow answer for the previous customer must not replace this one's list.
    let cancelled = false;
    async function loadSites() {
      if (!form.customer_id) { setSites([]); return; }
      const { data } = await supabase.from("sites").select("id, name, suburb, address_line1").eq("customer_id", form.customer_id).eq("is_active", true);
      if (cancelled) return;
      // Keep a site added in the dialog while this load was in flight.
      setSites((prev) => {
        const loaded = data ?? [];
        const added = prev.filter(
          (p) => addedSites.current.get(p.id) === form.customer_id && !loaded.some((l) => l.id === p.id)
        );
        return [...loaded, ...added];
      });
    }
    loadSites();
    return () => { cancelled = true; };
  }, [form.customer_id]);

  function set(field: string, value: string | null) {
    setForm((prev) => ({ ...prev, [field]: value ?? "" }));
    clearError(field);
  }

  function toggleAssignee(staffId: string) {
    setAssignees((prev) => (prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Every problem at once, each under its own field.
    const problems: FieldErrors = {};
    if (!form.title.trim()) problems.title = "Give the job a title.";
    if (!form.customer_id) problems.customer_id = "Pick the customer.";
    const built = scheduleColumnsFromForm(schedule, { optional: true });
    if (!built.ok) problems.schedule = built.error;
    const costCentreForBookings = built.ok && built.columns.scheduled_start ? bookingCostCentreShown : null;
    if (built.ok && built.columns.scheduled_start && !costCentreForBookings) problems.booking_cost_centre = `${PICK_COST_CENTRE} for the booking.`;
    // No value and no lines = no PO yet (a service call, or the PO comes
    // later). Lines with no value make a PO worth their total — a cartage
    // line with hours only is a $0 PO.
    const hasPo = hasBuilderPo({ value: poValue, lines: poLines });
    const planned = hasPo ? planBuilderPo({ value: poValue, lines: poLines }, costCentres) : null;
    if (planned && !planned.ok) problems.po = planned.error;
    if (firstErrorField(problems) || !built.ok) {
      showErrors(problems);
      return;
    }
    setErrors({});
    setLoading(true);
    // The crew is saved in two steps, both through paths the database already
    // translates (0059 + 0079), rather than by writing job_bookings here:
    //   1. the job is inserted with the FIRST technician as assigned_to.
    //      0059's collapse trigger makes them the crew; with a schedule, 0079's
    //      jobs_schedule_to_bookings then books that crew on the window (one
    //      unassigned booking if nobody was picked) — exactly what this form
    //      did before it took more than one technician;
    //   2. with more than one, set_job_assignments adds the rest. 0079's
    //      job_assignments_to_bookings gives each new crew member their own
    //      booking on the job's one window (all bookings share it, so it is
    //      never the "several windows" case), so N technicians = N bookings,
    //      not one collapsed booking. Without a schedule there are no
    //      bookings and they simply join the crew.
    // Writing assigned_to alone for everyone would collapse the crew to one
    // person (0059); inserting job_bookings directly would duplicate rules the
    // triggers own. The RPC returns the resulting crew and setJobAssignments
    // checks it, so a technician RLS dropped is reported, not lost silently.
    const payload: any = {
      ...form,
      assigned_to: assignees[0] ?? null,
      site_id: form.site_id || null,
      customer_po: normalizeCustomerPo(form.customer_po),
      ...built.columns,
    };
    // Supervisor / site contact (0130): sent only when typed, so a database
    // without the columns still takes a job with none.
    delete payload.site_contact_name;
    delete payload.site_contact_phone;
    const contact = normalizeSiteContact(form.site_contact_name, form.site_contact_phone);
    if (contact.site_contact_name) payload.site_contact_name = contact.site_contact_name;
    if (contact.site_contact_phone) payload.site_contact_phone = contact.site_contact_phone;
    let { data, error } = await supabase.from("jobs").insert(payload).select("id, job_number").single();
    if (error && isMissingSiteContactColumn(error)) {
      delete payload.site_contact_name;
      delete payload.site_contact_phone;
      ({ data, error } = await supabase.from("jobs").insert(payload).select("id, job_number").single());
      if (!error) toast.warning("Job saved without the supervisor — that isn't switched on yet.");
    }
    if (error) {
      toast.error(userMessage(error));
      setLoading(false);
      return;
    }
    // The job exists now: its draft is done with, whatever follows.
    draft.clear();
    let crewFailed = false;
    if (data?.id && assignees.length > 1) {
      const crew = await setJobAssignments(supabase as unknown as ScheduleWriteClient, data.id, assignees);
      if (!crew.ok) {
        console.error("New job crew not saved:", crew.error);
        crewFailed = true;
      }
    }
    let poSaved = true;
    if (data?.id && planned?.ok) poSaved = await saveBuilderPo(data.id, data.job_number, payload.customer_po, planned.po);
    // The bookings 0079 made from the schedule get the cost centre picked:
    // the PO line for it (added at $0, or `<job>-1` made at $0, when the job
    // has none) — the office user's own write, through the same route as the
    // Schedule dialog's "Add to this job".
    let costCentreFailed = false;
    if (data?.id && costCentreForBookings) {
      const res = await fetch(`/api/jobs/${data.id}/booking-cost-centre`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ costCentreId: costCentreForBookings, applyToBookings: true }),
      }).catch(() => null);
      costCentreFailed = !res?.ok;
    }
    if (data?.id) {
      // After the crew and the cost centre, so each technician's booking gets its calendar event.
      fetch(`/api/jobs/${data.id}/sync-calendar`, { method: "POST" }).catch(() => {});
    }
    // Anything that didn't save: land on the job with a "Next steps" card
    // (lib/job-setup-steps.ts) — Retry for the crew and cost centre, the PO
    // tab for the PO — instead of a "Job created, but…" toast.
    const setup = setupQuery({
      po: !!data?.id && !poSaved,
      crewIds: crewFailed ? assignees : null,
      costCentreId: costCentreFailed ? costCentreForBookings : null,
    });
    if (data?.id && setup) {
      toast.warning("Job created — a few things still need doing.");
      window.location.href = `/dashboard/jobs/${data.id}?${setup}`;
      return;
    }
    toast.success("Job created successfully");
    window.location.href = "/dashboard/jobs";
  }

  // The PO row and its split lines. Not atomic with the job: a failure here
  // leaves a job without a PO, which the caller reports.
  async function saveBuilderPo(
    jobId: string,
    jobNumber: number | null,
    customerPo: string | null,
    po: Extract<ReturnType<typeof planBuilderPo>, { ok: true }>["po"]
  ): Promise<boolean> {
    const { data: row, error } = await supabase
      .from("purchase_orders")
      .insert({
        job_id: jobId,
        po_number: customerPo || `${jobNumber ?? "JOB"}-1`,
        total_value: po.value,
        total_hours: po.totalHours,
      })
      .select("id")
      .single();
    if (error || !row) return false;
    if (po.lines.length === 0) return true;
    const { error: linesError } = await supabase.from("po_cost_centers").insert(po.lines.map((l) => ({ ...l, po_id: row.id })));
    return !linesError;
  }

  return (
    <div className="p-6 max-w-2xl space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/jobs">
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500">
            <ArrowLeft className="w-4 h-4" /> Back
          </Button>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">New Job</h1>
      </div>

      {draft.restoredAt && <DraftBanner savedAt={draft.restoredAt} onDiscard={startAgain} />}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Job Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {templates.length > 0 && (
              <div className="space-y-2">
                <Label>Start from template</Label>
                <Select value={templateId} onValueChange={(v) => applyTemplate(String(v ?? ""))}>
                  <SelectTrigger className="max-w-sm"><SelectValue placeholder="No template" /></SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name}{t.customerName ? ` — ${t.customerName}` : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-slate-400">
                  Fills the customer, type, priority, description and PO split. <Link href="/dashboard/settings/job-templates" className="underline">Manage templates</Link>
                </p>
              </div>
            )}
            <div id="field-title" className="space-y-2">
              <Label htmlFor="title">Job Title *</Label>
              <Input
                id="title"
                value={form.title}
                onChange={(e) => { setTitlePattern(null); set("title", e.target.value); }}
                required
                aria-invalid={!!errors.title}
                aria-describedby={errors.title ? "title-error" : undefined}
                placeholder="e.g. Fix burst pipe in bathroom"
              />
              <FieldError id="title-error" message={errors.title} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div id="field-customer_id" className="space-y-2">
                <Label>Customer *</Label>
                <CustomerPicker value={form.customer_id} onChange={(v) => set("customer_id", v)} placeholder="Search customers..." error={!!errors.customer_id} allowCreate />
                <FieldError message={errors.customer_id} />
              </div>
              <div className="space-y-2">
                <Label>Site</Label>
                <SitePicker
                  sites={sites}
                  value={form.site_id}
                  onChange={(id) => set("site_id", id)}
                  onAddNew={() => setAddSiteOpen(true)}
                  disabled={!form.customer_id}
                  placeholder={form.customer_id ? "Select site" : "Select customer first"}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Assign To</Label>
                {/* One or more; same toggles as the Schedule dialog's technicians. */}
                <div className="flex flex-wrap gap-1.5">
                  {staff.map((s) => {
                    const active = assignees.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleAssignee(s.id)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                          active ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-600 hover:bg-slate-50",
                        )}
                      >
                        {active && <Check className="w-3 h-3" />}
                        {s.full_name}
                        {s.role !== "technician" && <span className="text-slate-400">({s.role})</span>}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-400">
                  {assignees.length === 0
                    ? "Nobody picked = unassigned."
                    : assignees.length === 1
                      ? "Tap more names to send a crew."
                      : "Each technician gets their own booking when the job is scheduled."}
                </p>
              </div>
              <div className="space-y-2">
                <Label>Job Type</Label>
                <Select value={form.job_type} onValueChange={(v) => set("job_type", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="service">Service</SelectItem>
                    <SelectItem value="installation">Installation</SelectItem>
                    <SelectItem value="maintenance">Maintenance</SelectItem>
                    <SelectItem value="emergency">Emergency</SelectItem>
                    <SelectItem value="quote">Quote</SelectItem>
                    <SelectItem value="project">Project</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Select value={form.priority} onValueChange={(v) => set("priority", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => set("status", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="scheduled">Scheduled</SelectItem>
                    <SelectItem value="in_progress">In Progress</SelectItem>
                    {/* A new job can't start Completed or Cancelled (UX audit, Dec 2026). */}
                    <SelectItem value="on_hold">On Hold</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div id="field-schedule" className="space-y-2">
              <Label>Schedule</Label>
              <ScheduleFields value={schedule} onChange={(v) => { setSchedule(v); clearError("schedule"); }} optional />
              <FieldError message={errors.schedule} />
            </div>
            {scheduled && (
              <div id="field-booking_cost_centre" className="space-y-2">
                <Label>Cost centre for the booking{assignees.length > 1 ? "s" : ""} *</Label>
                <Select value={bookingCostCentreShown} onValueChange={(v) => { setBookingCostCentre((v as string) || null); clearError("booking_cost_centre"); }}>
                  <SelectTrigger className={cn("max-w-sm", !bookingCostCentreShown && "border-red-400")}>
                    <SelectValue placeholder={PICK_COST_CENTRE} />
                  </SelectTrigger>
                  <SelectContent>
                    {costCentres.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {splitCentreIds.length > 0 && !splitCentreIds.includes(c.id) ? " (added to the PO)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-slate-400">
                  What the scheduled work is costed to. Book other days or cost centres afterwards in Schedule Job.
                </p>
                <FieldError message={errors.booking_cost_centre} />
              </div>
            )}
            <div id="field-po" className="rounded-lg border border-slate-200">
              <button
                type="button"
                aria-expanded={showBuilder}
                aria-controls="builder-section"
                disabled={builderFilled}
                onClick={() => setBuilderOpen((o) => !o)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium text-slate-700 disabled:cursor-default"
              >
                <span>
                  Builder, supervisor &amp; PO
                  <span className="ml-2 font-normal text-slate-400">
                    {builderFilled ? "filled in" : "optional — for builders' jobs"}
                  </span>
                </span>
                {!builderFilled && <ChevronDown className={cn("h-4 w-4 transition-transform", showBuilder && "rotate-180")} aria-hidden />}
              </button>
              {showBuilder && (
                <div id="builder-section" className="space-y-4 border-t border-slate-200 p-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="site_contact_name">Supervisor / site contact</Label>
                    <Input
                      id="site_contact_name"
                      value={form.site_contact_name}
                      onChange={(e) => set("site_contact_name", e.target.value)}
                      maxLength={SITE_CONTACT_NAME_MAX}
                      placeholder="e.g. the builder's supervisor"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="site_contact_phone">Their phone</Label>
                    <Input
                      id="site_contact_phone"
                      type="tel"
                      value={form.site_contact_phone}
                      onChange={(e) => set("site_contact_phone", e.target.value)}
                      maxLength={SITE_CONTACT_PHONE_MAX}
                      placeholder="e.g. 0400 123 456"
                    />
                  </div>
                  <p className="sm:col-span-2 -mt-2 text-xs text-slate-400">Goes on the job, and on its invoices as &quot;Attn:&quot;.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="customer_po">Builder&apos;s PO number</Label>
                  <Input
                    id="customer_po"
                    value={form.customer_po}
                    onChange={(e) => set("customer_po", e.target.value)}
                    maxLength={CUSTOMER_PO_MAX}
                    placeholder="e.g. 4500123"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="po_value">PO value (ex GST)</Label>
                  <Input
                    id="po_value"
                    inputMode="decimal"
                    value={poValue}
                    onChange={(e) => { setPoValue(e.target.value); clearError("po"); }}
                    placeholder="Blank = the cost centres' total, or no PO yet"
                    className="max-w-xs"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Split across cost centres</Label>
                  <p className="text-xs text-slate-400">
                    Each cost centre&apos;s share is its budget, e.g. Below Ground Drainage and Transport for a drainage PO.
                    A line can be hours only (truck cartage with no price yet). Leave the value and the lines blank for no PO.
                  </p>
                  <BuilderPoLines
                    value={poValue}
                    lines={poLines}
                    onChange={(l) => { setPoLines(l); clearError("po"); }}
                    costCentres={costCentres}
                    stages={stages}
                    loadError={costCentresFailed}
                    onCostCentreAdded={(c) => setCostCentres((prev) => [...prev, c])}
                    valueFromLines
                  />
                </div>
                  <FieldError message={errors.po} />
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea id="description" value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="Describe the work required..." rows={3} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="notes">Internal Notes</Label>
              <Textarea id="notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Notes for the technician..." rows={2} />
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Link href="/dashboard/jobs"><Button variant="outline" type="button">Cancel</Button></Link>
          <Button type="submit" disabled={loading}>{loading ? "Saving..." : "Create Job"}</Button>
        </div>
      </form>

      <AddSiteDialog
        customerId={form.customer_id}
        open={addSiteOpen}
        onOpenChange={setAddSiteOpen}
        onCreated={(site) => {
          // The new (or matching existing) site joins the list and is
          // selected; everything else typed on the form is untouched.
          addedSites.current.set(site.id, form.customer_id);
          setSites((prev) => (prev.some((s) => s.id === site.id) ? prev : [...prev, site]));
          set("site_id", site.id);
        }}
      />
    </div>
  );
}
