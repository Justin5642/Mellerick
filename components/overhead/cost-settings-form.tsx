"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import type { CostSettings, WorkersCompClass } from "@/lib/overhead";

// Company cost settings for the overhead calculator: wage on-cost rates,
// leave, workers comp per trade class, billable ratios and the margin floor.
// Saved through /api/overhead/settings (admin only).

type NumKey = Exclude<keyof CostSettings, "workers_comp_classes">;

const FIELDS: { key: NumKey; label: string; unit: string; hint: string }[] = [
  { key: "super_rate", label: "Superannuation", unit: "%", hint: "Super guarantee on ordinary pay" },
  { key: "payroll_tax_rate", label: "Payroll tax", unit: "%", hint: "0 if under the threshold (Vic 4.85% above it)" },
  { key: "leave_loading_rate", label: "Annual leave loading", unit: "%", hint: "On annual leave pay" },
  { key: "annual_leave_hours", label: "Annual leave", unit: "h/yr", hint: "At 38 h/week (4 weeks = 152)" },
  { key: "personal_leave_hours", label: "Personal leave allowance", unit: "h/yr", hint: "At 38 h/week (10 days = 76)" },
  { key: "public_holiday_hours", label: "Public holidays", unit: "h/yr", hint: "At 38 h/week (11 days = 83.6)" },
  { key: "lsl_accrual_rate", label: "Long service leave accrual", unit: "%", hint: "Of ordinary pay (Vic 1/60 ≈ 1.67)" },
  { key: "default_billable_ratio", label: "Default billable ratio", unit: "%", hint: "Productive ÷ paid hours, until 12 months of timesheets" },
  { key: "target_billable_ratio", label: "Target billable ratio", unit: "%", hint: "Below this is flagged" },
  { key: "margin_floor_pct", label: "Margin floor", unit: "%", hint: "Of sell rate — quotes and people below it are flagged" },
];

export function CostSettingsForm({ settings }: { settings: CostSettings }) {
  const router = useRouter();
  const initial = () => ({
    values: Object.fromEntries(FIELDS.map((f) => [f.key, String(settings[f.key])])) as Record<NumKey, string>,
    classes: settings.workers_comp_classes.map((c) => ({ ...c, rate: String(c.rate) })),
  });
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(state) !== JSON.stringify(initial());

  async function save() {
    setBusy(true);
    try {
      const body = {
        ...Object.fromEntries(FIELDS.map((f) => [f.key, state.values[f.key]])),
        workers_comp_classes: state.classes.map((c) => ({ key: c.key, name: c.name, rate: c.rate })),
      };
      const res = await fetch("/api/overhead/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't save the settings.");
      toast.success("Settings saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the settings.");
    } finally {
      setBusy(false);
    }
  }

  const setClass = (i: number, patch: Partial<Omit<WorkersCompClass, "rate"> & { rate: string }>) =>
    setState((s) => ({ ...s, classes: s.classes.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));

  return (
    <Card>
      <CardContent className="p-4 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">Cost settings</h2>
          <Button size="sm" onClick={save} disabled={!dirty || busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.key} className="space-y-1 text-sm">
              <span className="text-slate-700">{f.label} <span className="text-xs text-slate-400">({f.unit})</span></span>
              <Input
                type="number"
                step="0.01"
                value={state.values[f.key]}
                onChange={(e) => setState((s) => ({ ...s, values: { ...s.values, [f.key]: e.target.value } }))}
              />
              <span className="block text-xs text-slate-500">{f.hint}</span>
            </label>
          ))}
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-800">Workers compensation rate per trade class</h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setState((s) => ({ ...s, classes: [...s.classes, { key: "", name: "", rate: "0" }] }))}
            >
              <Plus /> Add class
            </Button>
          </div>
          {state.classes.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input aria-label="Class name" placeholder="e.g. Plumbing" value={c.name} onChange={(e) => setClass(i, { name: e.target.value })} className="flex-1" />
              <Input aria-label="Rate %" type="number" step="0.01" value={c.rate} onChange={(e) => setClass(i, { rate: e.target.value })} className="w-28 text-right" />
              <span className="text-xs text-slate-400">% of wages</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${c.name || "class"}`}
                onClick={() => setState((s) => ({ ...s, classes: s.classes.filter((_, j) => j !== i) }))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <p className="text-xs text-slate-500">
            Pick each person&apos;s class on their cost sheet. Someone with no class keeps their own rate from Staff → Cost.
            Removing a class sends anyone on it back to their own rate.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
