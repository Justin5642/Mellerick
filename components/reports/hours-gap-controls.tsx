"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

// Reports → Hours gap: the client pieces — Sync from Xero (office/admin), the
// admin's pairing of unmatched Xero employees, and the two settings (flag %
// for admins, on-cost % for the director). Every write is a route that checks
// the role, and the database decides again (0145 — a draft, not applied yet).

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "Couldn't reach the server — check your connection and try again." } };
  }
}

export function HoursGapSyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function sync() {
    setBusy(true);
    const { ok, data } = await send("/api/hours-gap/sync", "POST");
    setBusy(false);
    if (!ok) {
      toast.error(typeof data.error === "string" ? data.error : "Couldn't sync from Xero.");
      router.refresh();
      return;
    }
    const left = Number(data.payslipsLeft ?? 0);
    toast.success(
      `Synced ${Number(data.timesheetDays ?? 0)} timesheet days for ${Number(data.matched ?? 0)} people.${left ? ` ${left} payslips still to read — press Sync again in a minute.` : ""}`
    );
    router.refresh();
  }
  return (
    <Button variant="outline" className="gap-2" onClick={sync} disabled={busy}>
      <RefreshCw className={`w-4 h-4 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Syncing…" : "Sync from Xero"}
    </Button>
  );
}

export function HoursGapLinkRow({ employee, staff }: { employee: { id: string; name: string }; staff: { id: string; full_name: string | null }[] }) {
  const router = useRouter();
  const [staffId, setStaffId] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!staffId) return;
    setBusy(true);
    const { ok, data } = await send("/api/hours-gap/link", "POST", { xeroEmployeeId: employee.id, staffId });
    setBusy(false);
    if (!ok) {
      toast.error(typeof data.error === "string" ? data.error : "Couldn't save the pairing.");
      return;
    }
    toast.success(`${employee.name} paired.`);
    router.refresh();
  }
  return (
    <li className="flex flex-wrap items-center gap-2 py-1">
      <span className="min-w-40 text-sm text-slate-800">{employee.name}</span>
      <select
        aria-label={`App staff member for ${employee.name}`}
        className="rounded-md border border-slate-200 bg-white px-2 py-1 text-sm"
        value={staffId}
        onChange={(e) => setStaffId(e.target.value)}
      >
        <option value="">Pick a staff member…</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.full_name ?? "Unnamed"}
          </option>
        ))}
      </select>
      <Button size="sm" variant="outline" disabled={!staffId || busy} onClick={save}>
        {busy ? "Saving…" : "Pair"}
      </Button>
    </li>
  );
}

export function HoursGapSettings({ flagPct, onCostPct, canFlag }: { flagPct: number; onCostPct: number | null; canFlag: boolean }) {
  const router = useRouter();
  const [flag, setFlag] = useState(String(flagPct));
  const [onCost, setOnCost] = useState(onCostPct === null ? "" : String(onCostPct));
  const [busy, setBusy] = useState(false);
  if (!canFlag && onCostPct === null) return null;
  async function save() {
    setBusy(true);
    const body: Record<string, number> = {};
    if (canFlag) body.flagPct = Number(flag);
    if (onCostPct !== null) body.onCostPct = Number(onCost);
    const { ok, data } = await send("/api/hours-gap/settings", "PATCH", body);
    setBusy(false);
    if (!ok) {
      toast.error(typeof data.error === "string" ? data.error : "Couldn't save the setting.");
      return;
    }
    toast.success("Settings saved.");
    router.refresh();
  }
  return (
    <div className="flex flex-wrap items-end gap-3">
      {canFlag && (
        <label className="text-sm text-slate-600">
          Flag a gap over (%)
          <input type="number" min={0} max={100} step={0.5} value={flag} onChange={(e) => setFlag(e.target.value)} className="ml-2 w-20 rounded-md border border-slate-200 px-2 py-1" />
        </label>
      )}
      {onCostPct !== null && (
        <label className="text-sm text-slate-600">
          On-cost (%) — director only
          <input type="number" min={0} max={200} step={0.5} value={onCost} onChange={(e) => setOnCost(e.target.value)} className="ml-2 w-20 rounded-md border border-slate-200 px-2 py-1" />
        </label>
      )}
      <Button size="sm" variant="outline" onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}
