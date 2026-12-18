"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { AdminLicences } from "@/components/licences/admin-licences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2 } from "lucide-react";
import { computeLoadedCost, LEAVE_TYPE_LABELS, type StaffCostInputs } from "@/lib/staff-cost";
import { costPerHourOf } from "@/lib/fleet-costs";
import { formatDate } from "@/lib/date";
import { validateLeaveTimes } from "@/lib/staff-leave";

interface LeaveEntry {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  hours: number;
  notes: string | null;
  /** Unpaid leave from Xero (0141 — a draft, not applied yet): shown on the schedule, not paid hours. */
  unpaid?: boolean | null;
  /** Part-day hours (0112 — a draft, not applied yet); absent on a database without them. */
  start_time?: string | null;
  end_time?: string | null;
}

const emptyCostForm: StaffCostInputs = {
  hourly_rate: 0,
  super_rate: 12, // Super Guarantee from 1 July 2025
  workers_comp_rate: 0,
  leave_loading_rate: 0,
  annual_fixed_oncosts: 0,
  target_hours_per_week: 38,
};

const emptyLeaveForm = { leave_type: "sick", start_date: "", end_date: "", hours: "", notes: "", start_time: "", end_time: "" };

interface Props {
  staffId: string;
  staffName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Open on this tab — "leave" when arriving from a leave tile on the schedule. */
  initialTab?: "cost" | "leave" | "licences";
}

export function StaffCostDialog({ staffId, staffName, open, onOpenChange, initialTab = "cost" }: Props) {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [costForm, setCostForm] = useState<StaffCostInputs>(emptyCostForm);
  // Billing (not cost) input -- kept separate from StaffCostInputs/
  // computeLoadedCost since it's what the customer is charged, not what
  // this person costs the business. Empty string = no override, fall back
  // to the company-wide flat/loaded-cost rate (see lib/labour-billing.ts).
  const [chargeOutRate, setChargeOutRate] = useState<string>("");
  const [leaveEntries, setLeaveEntries] = useState<LeaveEntry[]>([]);
  const [leaveForm, setLeaveForm] = useState(emptyLeaveForm);
  const [addingLeave, setAddingLeave] = useState(false);
  const [assignedVehicles, setAssignedVehicles] = useState<{ name: string; costPerHour: number }[]>([]);
  // Leave left, from the last Xero import (0104).
  // Read on its own so a missing table (before 0104 is applied) never stops
  // the rest of the dialog loading.
  const [balances, setBalances] = useState<{ leave_name: string; hours: number; as_of: string }[] | null>(null);

  useEffect(() => {
    if (!open) return;
    supabase
      .from("staff_leave_balances")
      .select("leave_name, hours, as_of")
      .eq("staff_id", staffId)
      .order("leave_name")
      .then(({ data, error }) => setBalances(error ? null : ((data ?? []) as any)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, staffId]);

  useEffect(() => {
    if (!open) return;
    async function load() {
      setLoading(true);
      const [{ data: profile }, { data: leave }, { data: vehicles }] = await Promise.all([
        supabase.from("staff_cost_profiles").select("*").eq("staff_id", staffId).maybeSingle(),
        supabase.from("staff_leave").select("*").eq("staff_id", staffId).order("start_date", { ascending: false }),
        // Vehicle(s) assigned to this staff member (Fleet page) -- their
        // $/hour cost gets folded into the loaded rate below, so the
        // technician's true cost reflects the actual vehicle they use.
        // Through /api/fleet/rates so the vehicle is costed at its actual rate
        // from logged Fleet costs (lib/fleet-costs.ts), like job costing.
        fetch(`/api/fleet/rates?assigned_to=${encodeURIComponent(staffId)}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((j) => ({ data: j.equipment as any[] }))
          .catch(() => supabase.from("equipment").select("*").eq("assigned_to", staffId).eq("is_active", true)),
      ]);
      if (profile) {
        setCostForm({
          hourly_rate: Number(profile.hourly_rate),
          super_rate: Number(profile.super_rate),
          workers_comp_rate: Number(profile.workers_comp_rate),
          leave_loading_rate: Number(profile.leave_loading_rate),
          annual_fixed_oncosts: Number(profile.annual_fixed_oncosts),
          target_hours_per_week: Number(profile.target_hours_per_week),
        });
        setChargeOutRate(profile.charge_out_rate != null ? String(profile.charge_out_rate) : "");
      } else {
        setCostForm(emptyCostForm);
        setChargeOutRate("");
      }
      setLeaveEntries((leave as any) ?? []);
      setAssignedVehicles(
        (vehicles ?? []).map((v: any) => ({ name: v.name, costPerHour: costPerHourOf(v) }))
      );
      setLoading(false);
    }
    load();
  }, [open, staffId]);

  function setField(field: keyof StaffCostInputs, value: string) {
    setCostForm((p) => ({ ...p, [field]: value === "" ? 0 : parseFloat(value) }));
  }

  async function saveCostProfile() {
    setSaving(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // `vehicle_cost_per_hour` is DERIVED (lib/staff-cost.ts:14-19) — summed from
    // the equipment assigned to this person — and is deliberately not a column
    // on staff_cost_profiles. Spreading costForm wholesale made the payload's
    // TYPE permit it, which the generated database types flagged the moment they
    // were wired in. It is not set today, so nothing is broken; splitting it out
    // means it cannot start being set by a later edit and fail the save at
    // runtime, which is the failure PostgREST gives for an unknown column.
    const { vehicle_cost_per_hour: _derived, ...storedCosts } = costForm;
    const { error } = await supabase.from("staff_cost_profiles").upsert({
      staff_id: staffId,
      ...storedCosts,
      charge_out_rate: chargeOutRate === "" ? null : parseFloat(chargeOutRate),
      updated_at: new Date().toISOString(),
      updated_by: user?.id ?? null,
    });
    setSaving(false);
    if (error) {
      toast.error("Failed to save cost profile");
      return;
    }
    toast.success("Cost profile saved");
    // Keep a dated copy of the loaded-cost rates (overhead calculator; a no-op
    // until 0142 — a draft, not applied yet — exists). Best effort: the wage
    // is saved whatever happens here.
    void fetch("/api/overhead/snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Wages changed (Staff → Cost & Leave)" }),
    }).catch(() => undefined);
  }

  async function addLeave() {
    if (!leaveForm.start_date || !leaveForm.end_date || !leaveForm.hours) {
      toast.error("Start date, end date and hours are required");
      return;
    }
    // Part day (0112): optional From/To, Melbourne time, the same on each day.
    // The schedule then marks only those hours unavailable.
    const timeError = validateLeaveTimes(leaveForm.start_time, leaveForm.end_time);
    if (timeError) {
      toast.error(timeError);
      return;
    }
    setAddingLeave(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("staff_leave")
      .insert({
        staff_id: staffId,
        leave_type: leaveForm.leave_type,
        start_date: leaveForm.start_date,
        end_date: leaveForm.end_date,
        hours: parseFloat(leaveForm.hours),
        notes: leaveForm.notes || null,
        created_by: user?.id ?? null,
        // Only sent when given, so leave still logs on a database without 0112.
        ...(leaveForm.start_time && leaveForm.end_time ? { start_time: leaveForm.start_time, end_time: leaveForm.end_time } : {}),
      })
      .select()
      .single();
    setAddingLeave(false);
    if (error || !data) {
      const noColumns = error?.code === "PGRST204" || error?.code === "42703";
      toast.error(noColumns ? "Part-day times aren't switched on yet (0112) — log it without From/To." : "Failed to log leave");
      return;
    }
    setLeaveEntries((prev) => [data as LeaveEntry, ...prev]);
    setLeaveForm(emptyLeaveForm);
    toast.success("Leave logged");
  }

  async function deleteLeave(id: string) {
    const { error } = await supabase.from("staff_leave").delete().eq("id", id);
    if (error) {
      toast.error("Failed to delete leave entry");
      return;
    }
    setLeaveEntries((prev) => prev.filter((l) => l.id !== id));
  }

  const vehicleCostPerHour = assignedVehicles.reduce((sum, v) => sum + v.costPerHour, 0);
  const { annualLoadedCost, loadedHourlyRate } = computeLoadedCost({ ...costForm, vehicle_cost_per_hour: vehicleCostPerHour });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{staffName} — Cost, Leave &amp; Licences</DialogTitle>
        </DialogHeader>

        {loading ? (
          <p className="text-sm text-slate-400 py-8 text-center">Loading...</p>
        ) : (
          <Tabs defaultValue={initialTab}>
            <TabsList>
              <TabsTrigger value="cost">Cost Profile</TabsTrigger>
              <TabsTrigger value="leave">Leave Log</TabsTrigger>
              <TabsTrigger value="licences">Licences</TabsTrigger>
            </TabsList>

            <TabsContent value="licences" className="pt-3">
              <AdminLicences staffId={staffId} />
            </TabsContent>

            <TabsContent value="cost" className="space-y-4 pt-3">
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 space-y-1.5">
                <Label>Charge Out Rate ($/hr)</Label>
                <Input
                  type="number"
                  step="0.01"
                  placeholder="Company default"
                  value={chargeOutRate}
                  onChange={(e) => setChargeOutRate(e.target.value)}
                />
                <p className="text-xs text-amber-700">
                  What customers are billed for this person&apos;s ordinary hours -- overrides the company flat rate (or, for apprentices, their loaded cost rate + margin). Leave blank to use the company default. Overtime multipliers still apply on top. See Settings for the company-wide default rate.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Hourly Rate ($)</Label>
                  <Input type="number" step="0.01" value={costForm.hourly_rate} onChange={(e) => setField("hourly_rate", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Target Hours/Week</Label>
                  <Input type="number" step="0.5" value={costForm.target_hours_per_week} onChange={(e) => setField("target_hours_per_week", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Super (%)</Label>
                  <Input type="number" step="0.1" value={costForm.super_rate} onChange={(e) => setField("super_rate", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Workers Comp (%)</Label>
                  <Input type="number" step="0.1" value={costForm.workers_comp_rate} onChange={(e) => setField("workers_comp_rate", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Leave Loading (%)</Label>
                  <Input type="number" step="0.1" value={costForm.leave_loading_rate} onChange={(e) => setField("leave_loading_rate", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Annual Fixed On-costs ($)</Label>
                  <Input type="number" step="1" value={costForm.annual_fixed_oncosts} onChange={(e) => setField("annual_fixed_oncosts", e.target.value)} />
                  <p className="text-xs text-slate-400">Phone, tools/PPE, training — per year. Vehicle cost is added automatically below, based on any vehicle assigned to this technician on the Fleet page — don&apos;t also include it here.</p>
                </div>
              </div>

              {assignedVehicles.length > 0 && (
                <div className="rounded-lg bg-blue-50 border border-blue-200 p-3">
                  <p className="text-xs text-blue-700 font-medium mb-1">Assigned Vehicle{assignedVehicles.length > 1 ? "s" : ""}</p>
                  {assignedVehicles.map((v) => (
                    <div key={v.name} className="flex items-center justify-between text-sm text-blue-900">
                      <span>{v.name}</span>
                      <span>${v.costPerHour.toFixed(2)}/hr</span>
                    </div>
                  ))}
                  <p className="text-xs text-blue-600 mt-1">
                    +${vehicleCostPerHour.toFixed(2)}/hr folded into the loaded rate below
                  </p>
                </div>
              )}

              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500">Loaded Hourly Rate</p>
                  <p className="text-lg font-bold text-slate-900">${loadedHourlyRate.toFixed(2)}/hr</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Annual Loaded Cost</p>
                  <p className="text-lg font-bold text-slate-900">${annualLoadedCost.toLocaleString("en-AU", { maximumFractionDigits: 0 })}</p>
                </div>
              </div>

              <div className="flex justify-end">
                <Button onClick={saveCostProfile} disabled={saving}>{saving ? "Saving..." : "Save Cost Profile"}</Button>
              </div>
            </TabsContent>

            <TabsContent value="leave" className="space-y-4 pt-3">
              {balances && balances.length > 0 && (
                <div className="rounded-md border bg-slate-50 px-3 py-2 text-sm">
                  <p className="text-xs font-medium text-slate-500 mb-1">Leave left (from Xero, as of {new Date(`${balances[0].as_of}T00:00:00`).toLocaleDateString("en-AU")})</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {balances.map((b) => (
                      <span key={b.leave_name}>
                        {b.leave_name}: <span className={Number(b.hours) < 0 ? "font-semibold text-red-600" : "font-semibold text-slate-900"}>{Number(b.hours).toFixed(2)}h</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 items-end">
                <div className="space-y-1.5">
                  <Label>Type</Label>
                  <Select value={leaveForm.leave_type} onValueChange={(v) => setLeaveForm((p) => ({ ...p, leave_type: v ?? "sick" }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(LEAVE_TYPE_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Hours</Label>
                  <Input type="number" step="0.5" value={leaveForm.hours} onChange={(e) => setLeaveForm((p) => ({ ...p, hours: e.target.value }))} placeholder="e.g. 7.6" />
                </div>
                <div className="space-y-1.5">
                  <Label>Start Date</Label>
                  <Input type="date" value={leaveForm.start_date} onChange={(e) => setLeaveForm((p) => ({ ...p, start_date: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label>End Date</Label>
                  <Input type="date" value={leaveForm.end_date} onChange={(e) => setLeaveForm((p) => ({ ...p, end_date: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label>From (part day)</Label>
                  <Input type="time" value={leaveForm.start_time} onChange={(e) => setLeaveForm((p) => ({ ...p, start_time: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label>To (part day)</Label>
                  <Input type="time" value={leaveForm.end_time} onChange={(e) => setLeaveForm((p) => ({ ...p, end_time: e.target.value }))} />
                </div>
                <p className="col-span-2 text-xs text-slate-500 -mt-1">
                  Leave From/To empty for whole days. Shown on the schedule: office and admin see the type; others see &ldquo;Unavailable&rdquo;.
                </p>
                <div className="space-y-1.5 col-span-2">
                  <Label>Notes</Label>
                  <Input value={leaveForm.notes} onChange={(e) => setLeaveForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional" />
                </div>
              </div>
              <Button onClick={addLeave} disabled={addingLeave} size="sm">{addingLeave ? "Logging..." : "Log Leave"}</Button>

              <div className="space-y-2 pt-2 border-t">
                {leaveEntries.length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-4">No leave logged yet</p>
                ) : (
                  leaveEntries.map((l) => (
                    <div key={l.id} className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-2 text-sm">
                      <div>
                        <span className="font-medium text-slate-700">{LEAVE_TYPE_LABELS[l.leave_type] ?? l.leave_type}</span>
                        <span className="text-slate-400 ml-2 text-xs">
                          {formatDate(l.start_date)} – {formatDate(l.end_date)}
                        </span>
                        <span className="ml-2 font-semibold text-slate-800">{Number(l.hours).toFixed(1)}h</span>
                        {l.unpaid && <span className="ml-2 text-xs font-medium text-amber-700">Unpaid</span>}
                        {l.start_time && l.end_time && (
                          <span className="ml-2 text-xs text-slate-500">{l.start_time.slice(0, 5)}–{l.end_time.slice(0, 5)}</span>
                        )}
                        {l.notes && <p className="text-xs text-slate-400 mt-0.5">{l.notes}</p>}
                      </div>
                      <button aria-label="Delete this leave entry" onClick={() => deleteLeave(l.id)} className="text-slate-300 hover:text-red-500">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
