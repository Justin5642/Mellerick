"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { money, pct, rate } from "@/components/overhead/format";

// Overhead settings screen (build step 1): every overhead expense is its own
// editable line, grouped by category, with category subtotals, a grand total,
// and each line's share of the total and cost per productive hour. Lines can
// be added, renamed or archived (never deleted — archived lines drop out of
// the total but keep their history). Saves through /api/overhead/items, which
// also records a dated rate snapshot.

export interface EditorItem {
  id: string;
  category: string;
  name: string;
  annual_amount: number;
  notes: string | null;
  active: boolean;
  sort_order: number;
  share: number | null;
  perHour: number | null;
}

interface Props {
  items: EditorItem[];
  categories: { category: string; total: number; share: number | null; perHour: number | null }[];
  overheadTotal: number;
  overheadRate: number | null;
}

async function send(method: "POST" | "PATCH", body: Record<string, unknown>) {
  const res = await fetch("/api/overhead/items", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Couldn't save. Try again.");
  return json;
}

export function OverheadItemsEditor({ items, categories, overheadTotal, overheadRate }: Props) {
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ category: string; name: string; amount: string } | null>(null);

  const grouped = useMemo(() => {
    const order: string[] = [];
    const by = new Map<string, EditorItem[]>();
    for (const i of items) {
      if (!showArchived && !i.active) continue;
      if (!by.has(i.category)) {
        by.set(i.category, []);
        order.push(i.category);
      }
      by.get(i.category)!.push(i);
    }
    return order.map((c) => ({ category: c, items: by.get(c)!, sub: categories.find((x) => x.category === c) }));
  }, [items, categories, showArchived]);
  const archivedCount = items.filter((i) => !i.active).length;
  const categoryNames = [...new Set(items.map((i) => i.category))];

  async function save(id: string, patch: Record<string, unknown>, label: string) {
    setBusy(id);
    try {
      await send("PATCH", { id, ...patch });
      toast.success(label);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function add() {
    if (!adding) return;
    setBusy("new");
    const inCategory = items.filter((i) => i.category === adding.category.trim());
    const sort_order = inCategory.length ? Math.max(...inCategory.map((i) => i.sort_order)) + 1 : Math.max(0, ...items.map((i) => i.sort_order)) + 100;
    try {
      await send("POST", { category: adding.category, name: adding.name, annual_amount: adding.amount || 0, sort_order });
      toast.success("Line added");
      setAdding(null);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add the line. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          Total overhead <span className="font-semibold text-slate-900">{money(overheadTotal)}</span> a year ·{" "}
          <span className="font-semibold text-slate-900">{rate(overheadRate)}</span> per productive hour
        </p>
        <div className="flex items-center gap-2">
          {archivedCount > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
            </Button>
          )}
          <Button size="sm" onClick={() => setAdding({ category: categoryNames[0] ?? "", name: "", amount: "" })} disabled={!!adding}>
            <Plus /> Add line
          </Button>
        </div>
      </div>

      {adding && (
        <Card>
          <CardContent className="p-4 grid gap-3 sm:grid-cols-[1fr_1.5fr_10rem_auto] items-end">
            <label className="text-xs text-slate-500 space-y-1">
              Category
              <Input list="overhead-categories" value={adding.category} onChange={(e) => setAdding({ ...adding, category: e.target.value })} />
              <datalist id="overhead-categories">{categoryNames.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="text-xs text-slate-500 space-y-1">
              Line item
              <Input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="e.g. Office admin — Sam" autoFocus />
            </label>
            <label className="text-xs text-slate-500 space-y-1">
              Annual amount ($)
              <Input type="number" inputMode="decimal" min={0} step="0.01" value={adding.amount} onChange={(e) => setAdding({ ...adding, amount: e.target.value })} />
            </label>
            <div className="flex gap-2">
              <Button size="sm" onClick={add} disabled={busy === "new" || !adding.category.trim() || !adding.name.trim()}>Add</Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr className="text-right">
                <th className="text-left font-medium px-4 py-2">Line item</th>
                <th className="font-medium px-4 py-2 w-40">Annual amount ($)</th>
                <th className="font-medium px-4 py-2">Share</th>
                <th className="font-medium px-4 py-2">Per productive hour</th>
                <th className="text-left font-medium px-4 py-2">Notes</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            {grouped.map((g) => (
              <tbody key={g.category} className="divide-y divide-slate-100 border-t border-slate-200">
                <tr className="bg-slate-50/60">
                  <td className="px-4 py-2 font-semibold text-slate-800">{g.category}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(g.sub?.total ?? 0)}</td>
                  <td className="px-4 py-2 text-right text-slate-500">{pct(g.sub?.share)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{rate(g.sub?.perHour)}</td>
                  <td colSpan={2} />
                </tr>
                {g.items.map((i) => (
                  <ItemRow key={i.id} item={i} busy={busy === i.id} onSave={save} />
                ))}
              </tbody>
            ))}
            <tbody>
              <tr className="text-right font-semibold bg-slate-100 border-t border-slate-200">
                <td className="text-left px-4 py-2">Grand total</td>
                <td className="px-4 py-2">{money(overheadTotal)}</td>
                <td className="px-4 py-2 text-slate-500">{overheadTotal > 0 ? "100%" : "—"}</td>
                <td className="px-4 py-2">{rate(overheadRate)}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-xs text-slate-500">
        Vehicles assigned to a technician are already in that person&apos;s cost sheet — only enter non-job vehicles here.
        Office and other non-revenue staff go here as wages including their on-costs.
      </p>
    </div>
  );
}

function ItemRow({ item, busy, onSave }: { item: EditorItem; busy: boolean; onSave: (id: string, patch: Record<string, unknown>, label: string) => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(String(item.annual_amount || ""));
  const [notes, setNotes] = useState(item.notes ?? "");

  const commit = (field: "name" | "annual_amount" | "notes") => {
    if (field === "name" && name.trim() && name.trim() !== item.name) onSave(item.id, { name }, "Line renamed");
    if (field === "name" && !name.trim()) setName(item.name);
    if (field === "annual_amount" && Number(amount || 0) !== item.annual_amount) onSave(item.id, { annual_amount: amount || 0 }, "Amount saved");
    if (field === "notes" && notes.trim() !== (item.notes ?? "")) onSave(item.id, { notes }, "Notes saved");
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
  };

  return (
    <tr className={`text-right ${item.active ? "" : "opacity-50"}`}>
      <td className="text-left px-4 py-1.5">
        <Input aria-label="Line item" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => commit("name")} onKeyDown={onKey} disabled={busy || !item.active} className="h-7" />
      </td>
      <td className="px-4 py-1.5">
        <Input
          aria-label={`Annual amount for ${item.name}`}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={amount}
          placeholder="0"
          onChange={(e) => setAmount(e.target.value)}
          onBlur={() => commit("annual_amount")}
          onKeyDown={onKey}
          disabled={busy || !item.active}
          className="h-7 text-right"
        />
      </td>
      <td className="px-4 py-1.5 text-slate-500">{item.active ? pct(item.share, 1) : "archived"}</td>
      <td className="px-4 py-1.5">{item.active ? rate(item.perHour) : "—"}</td>
      <td className="text-left px-4 py-1.5">
        <Input aria-label={`Notes for ${item.name}`} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => commit("notes")} onKeyDown={onKey} disabled={busy || !item.active} className="h-7 text-xs" />
      </td>
      <td className="px-2 py-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          title={item.active ? "Archive this line" : "Restore this line"}
          aria-label={item.active ? `Archive ${item.name}` : `Restore ${item.name}`}
          disabled={busy}
          onClick={() => onSave(item.id, { active: !item.active }, item.active ? "Line archived" : "Line restored")}
        >
          {item.active ? <Archive /> : <ArchiveRestore />}
        </Button>
      </td>
    </tr>
  );
}
