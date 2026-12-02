"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CustomerPicker } from "@/components/customer-picker";
import { BuilderPoLines, blankLine, type StageOption } from "@/components/job/builder-po-lines";
import type { BuilderPoLineInput, CostCentreOption } from "@/lib/builder-po";
import {
  DESCRIPTION_MAX,
  JOB_TYPES,
  PRIORITIES,
  TEMPLATE_NAME_MAX,
  TITLE_PATTERN_MAX,
  formToTemplateLines,
  templateLinesToForm,
  type JobTemplate,
} from "@/lib/job-templates";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";

// Settings → Job templates (Justin, 1 Dec 2026: "Job template for Luxton
// jobs"). A builder's repeat job shape — customer, type, priority, title
// pattern, description and cost-centre lines — that New Job fills its form
// from. Office/admin (the routes and RLS from 0128 — a draft until applied — decide). Web only.

interface Draft {
  id: string | null;
  name: string;
  customerId: string;
  jobType: string;
  priority: string;
  titlePattern: string;
  description: string;
  isActive: boolean;
  lines: BuilderPoLineInput[];
}

const NONE = "__none__";
const emptyDraft = (): Draft => ({
  id: null,
  name: "",
  customerId: "",
  jobType: "project",
  priority: "normal",
  titlePattern: "{site}",
  description: "",
  isActive: true,
  lines: [blankLine()],
});
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default function JobTemplatesPage() {
  const [templates, setTemplates] = useState<JobTemplate[] | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [costCentres, setCostCentres] = useState<CostCentreOption[]>([]);
  const [stages, setStages] = useState<StageOption[]>([]);
  const [centresFailed, setCentresFailed] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    const res = await fetch("/api/job-templates").catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data) {
      toast.error(data?.error ?? "Couldn't load the job templates.");
      setTemplates([]);
      return;
    }
    setNotReady(data.ready === false);
    setTemplates(data.templates as JobTemplate[]);
  }

  useEffect(() => {
    void load();
    const supabase = createClient();
    void Promise.all([
      supabase.from("cost_centres").select("id, name").eq("is_active", true).order("sort_order"),
      supabase.from("cost_center_templates").select("name, cost_centre_id").eq("is_active", true).order("sort_order"),
    ]).then(([c, t]) => {
      setCentresFailed(!!c.error);
      setCostCentres((c.data as CostCentreOption[]) ?? []);
      setStages((t.data as StageOption[]) ?? []);
    });
  }, []);

  const centreName = (id: string) => costCentres.find((c) => c.id === id)?.name ?? "Retired cost centre";

  function edit(t: JobTemplate) {
    setDraft({
      id: t.id,
      name: t.name,
      customerId: t.customerId ?? "",
      jobType: t.jobType ?? NONE,
      priority: t.priority ?? NONE,
      titlePattern: t.titlePattern ?? "",
      description: t.description ?? "",
      isActive: t.isActive,
      lines: t.lines.length ? templateLinesToForm(t.lines) : [blankLine()],
    });
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    const body = {
      name: draft.name,
      customerId: draft.customerId || null,
      jobType: draft.jobType === NONE ? null : draft.jobType,
      priority: draft.priority === NONE ? null : draft.priority,
      titlePattern: draft.titlePattern,
      description: draft.description,
      isActive: draft.isActive,
      lines: formToTemplateLines(draft.lines),
    };
    const res = await fetch(draft.id ? `/api/job-templates/${draft.id}` : "/api/job-templates", {
      method: draft.id ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft.id ? body : { ...body, id: crypto.randomUUID() }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (!res?.ok) return toast.error(data?.error ?? "Couldn't reach the server. Check your connection and try again.");
    toast.success("Template saved");
    setDraft(null);
    void load();
  }

  async function remove(t: JobTemplate) {
    if (!(await confirmDialog(confirmFromText(`Delete the template "${t.name}"? Jobs made from it are not changed.`, { destructive: true })))) return;
    const res = await fetch(`/api/job-templates/${t.id}`, { method: "DELETE" }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) return toast.error(data?.error ?? "Couldn't delete the template.");
    void load();
  }

  async function setActive(t: JobTemplate, isActive: boolean) {
    const res = await fetch(`/api/job-templates/${t.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isActive }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) return toast.error(data?.error ?? "Couldn't save the template.");
    void load();
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="space-y-1">
        <Link href="/dashboard/settings" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="w-4 h-4" /> Settings
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Job templates</h1>
        <p className="text-sm text-slate-500">
          A builder&rsquo;s repeat job — e.g. &ldquo;Luxton — standard lot&rdquo;. On New Job, &ldquo;Start from template&rdquo; fills the customer,
          type, priority, description and the PO split; you pick the site and dates. A job page&rsquo;s &ldquo;Save as template&rdquo; makes one
          from a job.
        </p>
      </div>

      {notReady ? (
        <p className="text-sm text-slate-600">Job templates aren&rsquo;t switched on yet — they need the database change 0128.</p>
      ) : (
        <>
          {!draft && (
            <Button onClick={() => setDraft(emptyDraft())} className="gap-1.5">
              <Plus className="w-4 h-4" /> New template
            </Button>
          )}

          {draft && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{draft.id ? "Edit template" : "New template"}</CardTitle>
                <CardDescription>Everything but the name is optional.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="tpl-name">Name *</Label>
                  <Input id="tpl-name" value={draft.name} maxLength={TEMPLATE_NAME_MAX} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Luxton — standard lot" />
                </div>
                <div className="space-y-2">
                  <Label>Customer</Label>
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <CustomerPicker value={draft.customerId} onChange={(v) => setDraft({ ...draft, customerId: v ?? "" })} placeholder="Any customer" />
                    </div>
                    {draft.customerId && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setDraft({ ...draft, customerId: "" })}>
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Job type</Label>
                    <Select value={draft.jobType} onValueChange={(v) => setDraft({ ...draft, jobType: String(v) })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Leave as is</SelectItem>
                        {JOB_TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Priority</Label>
                    <Select value={draft.priority} onValueChange={(v) => setDraft({ ...draft, priority: String(v) })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Leave as is</SelectItem>
                        {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{label(p)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tpl-title">Title pattern</Label>
                  <Input id="tpl-title" value={draft.titlePattern} maxLength={TITLE_PATTERN_MAX} onChange={(e) => setDraft({ ...draft, titlePattern: e.target.value })} placeholder="{site} — Sewer & Stormwater" />
                  <p className="text-xs text-slate-400">{"{site}"} becomes the site you pick on New Job, {"{customer}"} the customer.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tpl-desc">Description</Label>
                  <Textarea id="tpl-desc" rows={3} maxLength={DESCRIPTION_MAX} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                </div>
                <div className="space-y-2">
                  <Label>Cost centres</Label>
                  <p className="text-xs text-slate-400">The PO split New Job starts with: allowed hours and, if it&rsquo;s always the same, the amount.</p>
                  <BuilderPoLines
                    value=""
                    lines={draft.lines}
                    onChange={(lines) => setDraft({ ...draft, lines })}
                    costCentres={costCentres}
                    stages={stages}
                    loadError={centresFailed}
                    onCostCentreAdded={(c) => setCostCentres((prev) => [...prev, c])}
                    valueFromLines
                  />
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
                  Offered on New Job
                </label>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
                  <Button onClick={save} disabled={saving || !draft.name.trim()}>{saving ? "Saving…" : "Save template"}</Button>
                </div>
              </CardContent>
            </Card>
          )}

          {templates === null ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : templates.length === 0 ? (
            <p className="text-sm text-slate-500">No templates yet.</p>
          ) : (
            <div className="space-y-2">
              {templates.map((t) => (
                <Card key={t.id} className={t.isActive ? "" : "opacity-60"}>
                  <CardContent className="p-4 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5 text-sm">
                      <div className="font-medium text-slate-900">
                        {t.name} {!t.isActive && <span className="text-xs text-slate-400">(not offered)</span>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {[t.customerName ?? "Any customer", t.jobType && label(t.jobType), t.priority && `${label(t.priority)} priority`].filter(Boolean).join(" · ")}
                      </div>
                      {t.titlePattern && <div className="text-xs text-slate-500">Title: {t.titlePattern}</div>}
                      {t.lines.length > 0 && (
                        <div className="text-xs text-slate-500">
                          {t.lines.map((l) => `${l.stage ? `${l.stage} (${centreName(l.costCentreId)})` : centreName(l.costCentreId)}${l.hours ? ` ${l.hours} h` : ""}`).join(" · ")}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setActive(t, !t.isActive)}>{t.isActive ? "Hide" : "Offer"}</Button>
                      <Button variant="ghost" size="sm" onClick={() => edit(t)} aria-label="Edit"><Pencil className="w-4 h-4" /></Button>
                      <Button variant="ghost" size="sm" onClick={() => remove(t)} aria-label="Delete" className="text-slate-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
