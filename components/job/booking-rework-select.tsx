"use client";

import { useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ReworkMistake } from "@/lib/booking-rework";

// "Rework for a mistake" on a booking (0131, draft; Justin, 2 Dec 2026). Picking a
// mistake makes this booking rework: the time clocked on it stays in the
// booking's cost centre (e.g. Below Ground) and is linked to the mistake by
// the database, so it shows as that mistake's cost and against the job's
// profit. "+ Log a new mistake" makes one on the spot (office/admin — RLS
// 0119); an admin can also say whose mistake it was (mistake_responsibility).

const NEW = "__new";

export function BookingReworkSelect({
  id,
  jobId,
  value,
  mistakes,
  categories,
  costCenterId,
  staff,
  isAdmin,
  onChange,
  onCreated,
}: {
  id: string;
  jobId: string;
  value: string | null;
  mistakes: ReworkMistake[];
  categories: { id: string; name: string }[];
  costCenterId: string | null;
  staff: { id: string; full_name: string }[];
  isAdmin: boolean;
  onChange: (mistakeId: string | null) => void;
  onCreated: (m: ReworkMistake) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [whose, setWhose] = useState("");
  const [saving, setSaving] = useState(false);

  // Closed mistakes aren't offered — unless this booking already names one.
  const options = mistakes.filter((m) => m.status !== "closed" || m.id === value);

  async function create() {
    const text = description.trim();
    if (!category || !text) return toast.error("Pick a category and say what went wrong.");
    setSaving(true);
    const supabase = createClient();
    const mistakeId = crypto.randomUUID();
    const { error } = await supabase
      .from("job_mistakes")
      .insert({ id: mistakeId, job_id: jobId, category_id: category, description: text, cost_center_id: costCenterId });
    if (error) {
      setSaving(false);
      console.error("rework mistake insert failed:", error.message);
      return toast.error("Couldn't log the mistake.");
    }
    if (isAdmin && whose) {
      const { error: wErr } = await supabase.from("mistake_responsibility").upsert({ mistake_id: mistakeId, staff_id: whose });
      if (wErr) toast.warning("Mistake logged — whose mistake wasn't saved. Set it on the PO tab's Mistakes card.");
    }
    setSaving(false);
    const made: ReworkMistake = { id: mistakeId, description: text, status: "open", occurred_on: null };
    onCreated(made);
    onChange(mistakeId);
    setAdding(false);
    setDescription("");
    setWhose("");
  }

  return (
    <div className="space-y-2">
      <select
        id={id}
        className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
        value={adding ? NEW : value ?? ""}
        onChange={(e) => {
          const v = e.target.value;
          if (v === NEW) return setAdding(true);
          setAdding(false);
          onChange(v || null);
        }}
      >
        <option value="">No — normal work</option>
        {options.map((m) => (
          <option key={m.id} value={m.id}>
            {m.description.length > 70 ? `${m.description.slice(0, 70)}…` : m.description}
            {m.status === "closed" ? " (closed)" : ""}
          </option>
        ))}
        <option value={NEW}>+ Log a new mistake…</option>
      </select>
      {adding && (
        <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/60 p-2">
          <select
            aria-label="Mistake category"
            className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">Category…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What went wrong?" maxLength={2000} />
          {isAdmin && (
            <select
              aria-label="Whose mistake"
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
              value={whose}
              onChange={(e) => setWhose(e.target.value)}
            >
              <option value="">Whose mistake (optional, admin only)…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.full_name}</option>
              ))}
            </select>
          )}
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={saving} onClick={() => void create()}>
              {saving ? "Logging…" : "Log mistake"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}
