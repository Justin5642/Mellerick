"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { EstimateBadge } from "@/components/overhead/not-ready";
import { hours, money, pct, rate } from "@/components/overhead/format";
import {
  isBillable,
  previewSheet,
  STANDARD_PAID_HOURS,
  type CostSettings,
  type EmployeeCostInputs,
  type EmployeeSheet,
  type TimesheetWindow,
} from "@/lib/overhead";

// Employee cost sheet (build step 2): one sheet per person, every component
// its own field, so the build-up of the hourly cost is visible. Inputs edit
// staff_cost_profiles (the same row as Staff → Cost & Leave) through
// /api/overhead/employees; calculated rows preview live and are exact after
// saving.

interface Props {
  employees: EmployeeCostInputs[];
  sheets: EmployeeSheet[];
  settings: CostSettings;
  productiveHours: Record<string, number>;
  timesheetWindow: TimesheetWindow | null;
  overheadTotal: number;
  productiveHoursTotal: number;
  companyRate: number | null;
  staffWithoutSheet: { id: string; name: string; role: string }[];
}

type Form = {
  pay_basis: "hourly" | "salary";
  hourly_rate: string;
  annual_salary: string;
  target_hours_per_week: string;
  workers_comp_class: string;
  tools_annual: string;
  vehicle_annual: string;
  phone_annual: string;
  training_annual: string;
  annual_fixed_oncosts: string;
  productive_hours_override: string;
  billable: "" | "yes" | "no";
  charge_out_rate: string;
};

const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

function formOf(e: EmployeeCostInputs): Form {
  return {
    pay_basis: e.pay_basis,
    hourly_rate: str(e.hourly_rate || null),
    annual_salary: str(e.annual_salary),
    target_hours_per_week: str(e.target_hours_per_week),
    workers_comp_class: e.workers_comp_class ?? "",
    tools_annual: str(e.tools_annual),
    vehicle_annual: str(e.vehicle_annual),
    phone_annual: str(e.phone_annual),
    training_annual: str(e.training_annual),
    annual_fixed_oncosts: str(e.other_annual || null),
    productive_hours_override: str(e.productive_hours_override),
    billable: e.billable === null ? "" : e.billable ? "yes" : "no",
    charge_out_rate: str(e.charge_out_rate),
  };
}

function inputsOf(base: EmployeeCostInputs, f: Form): EmployeeCostInputs {
  return {
    ...base,
    pay_basis: f.pay_basis,
    hourly_rate: Number(f.hourly_rate) || 0,
    annual_salary: numOrNull(f.annual_salary),
    target_hours_per_week: Number(f.target_hours_per_week) || 0,
    workers_comp_class: f.workers_comp_class || null,
    tools_annual: numOrNull(f.tools_annual),
    vehicle_annual: numOrNull(f.vehicle_annual),
    phone_annual: numOrNull(f.phone_annual),
    training_annual: numOrNull(f.training_annual),
    other_annual: Number(f.annual_fixed_oncosts) || 0,
    productive_hours_override: numOrNull(f.productive_hours_override),
    billable: f.billable === "" ? null : f.billable === "yes",
    charge_out_rate: numOrNull(f.charge_out_rate),
  };
}

export function EmployeeCostSheets(props: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(props.employees.find((e) => isBillable(e))?.staff_id ?? props.employees[0]?.staff_id ?? null);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);

  const savedSheet = new Map(props.sheets.map((s) => [s.staff_id, s]));
  const ordered = [...props.employees].sort((a, b) => Number(isBillable(b)) - Number(isBillable(a)) || a.name.localeCompare(b.name));
  const employee = props.employees.find((e) => e.staff_id === selected) ?? null;

  async function createSheet() {
    if (!adding) return;
    setBusy(true);
    try {
      const res = await fetch("/api/overhead/employees", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staff_id: adding, target_hours_per_week: 38 }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't add the cost sheet.");
      toast.success("Cost sheet added");
      setSelected(adding);
      setAdding("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add the cost sheet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
      <div className="space-y-3">
        <Card>
          <CardContent className="p-2">
            <ul className="space-y-0.5">
              {ordered.map((e) => {
                const s = savedSheet.get(e.staff_id);
                const bad = s?.marginPerHour !== null && s?.marginPerHour !== undefined && s.marginPerHour < 0;
                return (
                  <li key={e.staff_id}>
                    <button
                      type="button"
                      onClick={() => setSelected(e.staff_id)}
                      className={`w-full rounded px-2 py-1.5 text-left text-sm flex justify-between gap-2 ${
                        selected === e.staff_id ? "bg-blue-50 text-blue-800" : "hover:bg-slate-50 text-slate-700"
                      }`}
                    >
                      <span className="truncate">{e.name}</span>
                      <span className={`shrink-0 text-xs ${bad ? "text-red-600" : "text-slate-400"}`}>
                        {isBillable(e) ? (s?.loadedCostPerHour !== null && s?.loadedCostPerHour !== undefined ? `${rate(s.loadedCostPerHour)}/h` : "—") : "non-billable"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
        {props.staffWithoutSheet.length > 0 && (
          <div className="space-y-1.5">
            <label className="text-xs text-slate-500" htmlFor="add-sheet">Add a cost sheet for</label>
            <div className="flex gap-2">
              <select id="add-sheet" className="h-8 flex-1 rounded-lg border border-input bg-transparent px-2 text-sm" value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Choose…</option>
                {props.staffWithoutSheet.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}
              </select>
              <Button size="sm" onClick={createSheet} disabled={!adding || busy}>Add</Button>
            </div>
          </div>
        )}
      </div>

      {employee ? (
        <SheetEditor key={employee.staff_id} employee={employee} saved={savedSheet.get(employee.staff_id) ?? null} {...props} />
      ) : (
        <p className="text-sm text-slate-500">No cost sheets yet. Add one for each billable employee.</p>
      )}
    </div>
  );
}

function SheetEditor({ employee, saved, settings, productiveHours, timesheetWindow, overheadTotal, productiveHoursTotal, companyRate }: Props & { employee: EmployeeCostInputs; saved: EmployeeSheet | null }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(() => formOf(employee));
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(employee));

  const sheet = useMemo(() => {
    const otherHours = productiveHoursTotal - (saved?.billable ? saved.productiveHours : 0);
    const source = timesheetWindow ? { ...timesheetWindow, hours: productiveHours[employee.staff_id] ?? 0 } : undefined;
    return previewSheet(inputsOf(employee, form), settings, source, { overheadTotal, otherProductiveHours: otherHours, companyRate });
  }, [form, employee, saved, settings, productiveHours, timesheetWindow, overheadTotal, productiveHoursTotal, companyRate]);

  async function save() {
    setBusy(true);
    try {
      const body = {
        staff_id: employee.staff_id,
        ...form,
        billable: form.billable === "" ? null : form.billable === "yes",
      };
      const res = await fetch("/api/overhead/employees", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Couldn't save the cost sheet.");
      toast.success("Cost sheet saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save the cost sheet.");
    } finally {
      setBusy(false);
    }
  }

  const salary = form.pay_basis === "salary";
  const fieldCls = "h-7 w-36 text-right";

  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
          <div>
            <h2 className="font-semibold text-slate-900">{employee.name}</h2>
            <p className="text-xs text-slate-500">
              {employee.trade_level === "apprentice" ? "Apprentice" : "Qualified"} · {sheet.billable ? "Billable" : "Non-billable (cost goes in overhead lines instead)"}
            </p>
          </div>
          <Button size="sm" onClick={save} disabled={!dirty || busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="text-left font-medium px-4 py-2">Field</th>
              <th className="text-left font-medium px-4 py-2 w-24">Type</th>
              <th className="text-right font-medium px-4 py-2">Annual</th>
              <th className="text-left font-medium px-4 py-2">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <Row label="Pay basis" type="Input">
              <select className="h-7 rounded-lg border border-input bg-transparent px-2 text-sm" value={form.pay_basis} onChange={(e) => set("pay_basis", e.target.value as Form["pay_basis"])}>
                <option value="hourly">Hourly rate</option>
                <option value="salary">Salary</option>
              </select>
            </Row>
            {salary ? (
              <Row label="Salary" type="Input" note={`= ${rate(sheet.hourlyRate)}/h over paid hours`}>
                <Input className={fieldCls} type="number" min={0} step="0.01" value={form.annual_salary} onChange={(e) => set("annual_salary", e.target.value)} aria-label="Annual salary" />
              </Row>
            ) : (
              <Row label="Base hourly rate" type="Input" note="$ an hour">
                <Input className={fieldCls} type="number" min={0} step="0.01" value={form.hourly_rate} onChange={(e) => set("hourly_rate", e.target.value)} aria-label="Base hourly rate" />
              </Row>
            )}
            <Row label="Paid hours per week" type="Input" note={`${hours(sheet.paidHours)} a year (× 52)`}>
              <Input className={fieldCls} type="number" min={1} max={80} step="0.5" value={form.target_hours_per_week} onChange={(e) => set("target_hours_per_week", e.target.value)} aria-label="Paid hours per week" />
            </Row>
            <Calc label="Wages for time at work" value={sheet.wagesAtWork} note="Ordinary pay less the leave below" />
            <Calc label="Superannuation" value={sheet.superannuation} note={`${pct(settings.super_rate, 1)} of ordinary pay (Settings)`} />
            <Row label="Workers compensation" type="Calculated" value={sheet.workersComp} note={`${pct(sheet.workersCompRate, 2)}${sheet.workersCompClassName ? ` — ${sheet.workersCompClassName}` : " — person's own rate"}`}>
              <select className="h-7 rounded-lg border border-input bg-transparent px-2 text-xs" value={form.workers_comp_class} onChange={(e) => set("workers_comp_class", e.target.value)} aria-label="Workers comp class">
                <option value="">Person&apos;s own rate ({pct(employee.workers_comp_rate, 2)})</option>
                {settings.workers_comp_classes.map((c) => <option key={c.key} value={c.key}>{c.name} ({pct(c.rate, 2)})</option>)}
              </select>
            </Row>
            <Calc label="Payroll tax" value={sheet.payrollTax} note={`${pct(settings.payroll_tax_rate, 2)} of wages incl. super (Settings)`} />
            <Calc label="Annual leave" value={sheet.annualLeave} note={`${hours(settings.annual_leave_hours * sheet.paidHours / STANDARD_PAID_HOURS)} paid away from work`} />
            <Calc label="Annual leave loading" value={sheet.leaveLoading} note={`${pct(settings.leave_loading_rate, 1)} of annual leave pay`} />
            <Calc label="Personal leave allowance" value={sheet.personalLeave} note={`${hours(settings.personal_leave_hours * sheet.paidHours / STANDARD_PAID_HOURS)}`} />
            <Calc label="Public holidays" value={sheet.publicHolidays} note={`${hours(settings.public_holiday_hours * sheet.paidHours / STANDARD_PAID_HOURS)}`} />
            <Calc label="Long service leave accrual" value={sheet.lslAccrual} note={`${pct(settings.lsl_accrual_rate, 2)} of ordinary pay`} />
            <MoneyInput label="Personal tools and gear" value={form.tools_annual} onChange={(v) => set("tools_annual", v)} />
            <MoneyInput
              label="Personal vehicle (if assigned)"
              value={form.vehicle_annual}
              onChange={(v) => set("vehicle_annual", v)}
              placeholder={employee.fleetVehicleAnnual ? String(Math.round(employee.fleetVehicleAnnual)) : "0"}
              note={sheet.vehicleFromFleet ? (employee.fleetVehicleAnnual ? `From Fleet: ${money(employee.fleetVehicleAnnual)} (leave blank to keep)` : "None assigned in Fleet") : "Entered here (overrides Fleet)"}
            />
            <MoneyInput label="Phone" value={form.phone_annual} onChange={(v) => set("phone_annual", v)} />
            <MoneyInput label="Training and tickets" value={form.training_annual} onChange={(v) => set("training_annual", v)} />
            <MoneyInput label="Other on-costs" value={form.annual_fixed_oncosts} onChange={(v) => set("annual_fixed_oncosts", v)} note="Anything not itemised (same field as Staff → Cost)" />
            <tr className="bg-slate-50 font-semibold">
              <td className="px-4 py-2">Total annual wage cost</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">Calculated</td>
              <td className="px-4 py-2 text-right">{money(sheet.totalWageCost)}</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">Sum of the above</td>
            </tr>
            <Row
              label="Productive hours per year"
              type={sheet.productiveBasis === "override" ? "Override" : "Calculated"}
              value={null}
              display={<>{hours(sheet.productiveHours)}{sheet.productiveBasis === "estimate" && <EstimateBadge />}</>}
              note={
                sheet.productiveBasis === "timesheets"
                  ? "Job hours from timesheets, last 12 months"
                  : sheet.productiveBasis === "estimate"
                    ? `Paid hours × ${pct(settings.default_billable_ratio)} until 12 months of timesheets${sheet.measuredRatio !== null ? ` (timesheets so far: ${pct(sheet.measuredRatio)})` : ""}`
                    : "Manual override (part-year starter, apprentice)"
              }
            >
              <Input className="h-7 w-28 text-right" type="number" min={0} step="1" placeholder="auto" value={form.productive_hours_override} onChange={(e) => set("productive_hours_override", e.target.value)} aria-label="Productive hours override" />
            </Row>
            <Calc label="Billable ratio" display={pct(sheet.billableRatio)} note="Productive ÷ paid hours" />
            <Row label="Earns on jobs" type="Input" note="Default: technicians yes, office no">
              <select className="h-7 rounded-lg border border-input bg-transparent px-2 text-xs" value={form.billable} onChange={(e) => set("billable", e.target.value as Form["billable"])} aria-label="Billable">
                <option value="">Default ({employee.role === "technician" ? "yes" : "no"})</option>
                <option value="yes">Yes — billable</option>
                <option value="no">No — non-billable</option>
              </select>
            </Row>
            <tr><td colSpan={4} className="px-4 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Per productive hour</td></tr>
            <Calc label="Wage cost per productive hour" display={rate(sheet.wageCostPerHour)} />
            <Calc label="Overhead rate per productive hour" display={rate(sheet.overheadRate)} note="Same for everyone" />
            <tr className="bg-blue-50 font-semibold">
              <td className="px-4 py-2">Loaded cost per productive hour</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">Calculated</td>
              <td className="px-4 py-2 text-right text-blue-800">{rate(sheet.loadedCostPerHour)}</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">The break-even rate</td>
            </tr>
            <Row label="Sell rate" type="Input" note={sheet.sellRateIsCompany ? `Blank: company rate ${rate(companyRate)}` : "What the hour is charged at"}>
              <Input className={fieldCls} type="number" min={0} step="0.01" placeholder={companyRate ? String(companyRate) : ""} value={form.charge_out_rate} onChange={(e) => set("charge_out_rate", e.target.value)} aria-label="Sell rate" />
            </Row>
            <tr className={`font-semibold ${sheet.marginPerHour !== null && sheet.marginPerHour < 0 ? "bg-red-50 text-red-700" : ""}`}>
              <td className="px-4 py-2">Margin per hour</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">Calculated</td>
              <td className="px-4 py-2 text-right">{rate(sheet.marginPerHour)}</td>
              <td className="px-4 py-2 text-xs font-normal text-slate-500">
                Sell rate minus loaded cost{sheet.marginPct !== null ? ` · ${pct(sheet.marginPct)} of sell` : ""}
                {sheet.annualMargin !== null ? ` · ${money(sheet.annualMargin)} a year` : ""}
              </td>
            </tr>
          </tbody>
        </table>
        {dirty && <p className="px-4 py-2 text-xs text-amber-700 border-t border-slate-100">Preview — not saved yet.</p>}
      </CardContent>
    </Card>
  );
}

function Row({ label, type, children, note, value, display }: { label: string; type: string; children?: React.ReactNode; note?: string; value?: number | null; display?: React.ReactNode }) {
  return (
    <tr>
      <td className="px-4 py-1.5 text-slate-700">{label}</td>
      <td className="px-4 py-1.5 text-xs text-slate-400">{type}</td>
      <td className="px-4 py-1.5 text-right">
        <div className="flex items-center justify-end gap-2">
          {children}
          {display ?? (value !== undefined ? <span className="w-24 text-right">{money(value)}</span> : null)}
        </div>
      </td>
      <td className="px-4 py-1.5 text-xs text-slate-500">{note}</td>
    </tr>
  );
}

function Calc({ label, value, display, note }: { label: string; value?: number; display?: string; note?: string }) {
  return (
    <tr>
      <td className="px-4 py-1.5 text-slate-700">{label}</td>
      <td className="px-4 py-1.5 text-xs text-slate-400">Calculated</td>
      <td className="px-4 py-1.5 text-right">{display ?? money(value)}</td>
      <td className="px-4 py-1.5 text-xs text-slate-500">{note}</td>
    </tr>
  );
}

function MoneyInput({ label, value, onChange, note, placeholder }: { label: string; value: string; onChange: (v: string) => void; note?: string; placeholder?: string }) {
  return (
    <Row label={label} type="Input" note={note ?? "Annual amount"}>
      <Input className="h-7 w-36 text-right" type="number" min={0} step="1" placeholder={placeholder ?? "0"} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
    </Row>
  );
}
