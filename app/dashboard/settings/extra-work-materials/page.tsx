"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Plus } from "lucide-react";
import { isExtraWorkNotSwitchedOn } from "@/lib/extra-work";

// Settings → Extra work materials (0144, a draft): the short list the crew pick
// from when they record materials used on extra work. Names and units only —
// no prices. Office/admin edit it (RLS); hide an option instead of deleting
// it, so old entries keep their name.

interface MaterialOption {
  id: string;
  name: string;
  unit: string;
  sort_order: number;
  is_active: boolean;
}

export default function ExtraWorkMaterialsPage() {
  const [rows, setRows] = useState<MaterialOption[] | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("each");
  const [saving, setSaving] = useState(false);

  async function load() {
    const { data, error } = await createClient()
      .from("extra_work_material_options")
      .select("id, name, unit, sort_order, is_active")
      .order("sort_order")
      .order("name");
    if (error) {
      if (isExtraWorkNotSwitchedOn(error)) setNotReady(true);
      else toast.error("Couldn't load the materials list.");
      setRows([]);
      return;
    }
    setRows((data ?? []) as MaterialOption[]);
  }
  useEffect(() => {
    void load();
  }, []);

  async function add() {
    const n = name.trim();
    const u = unit.trim();
    if (!n || n.length > 120) return toast.error("Enter a name (up to 120 characters).");
    if (!u || u.length > 20) return toast.error("Enter a unit (up to 20 characters), e.g. m, each, bag.");
    setSaving(true);
    const max = Math.max(0, ...(rows ?? []).filter((r) => r.sort_order < 100).map((r) => r.sort_order));
    const { error } = await createClient().from("extra_work_material_options").insert({ name: n, unit: u, sort_order: max + 10 });
    setSaving(false);
    if (error) return toast.error(error.code === "23505" ? "That material is already on the list." : "Couldn't add the material.");
    setName("");
    setUnit("each");
    void load();
  }

  async function update(id: string, patch: Partial<MaterialOption>) {
    const { error } = await createClient().from("extra_work_material_options").update(patch).eq("id", id);
    if (error) return toast.error(error.code === "23505" ? "That material is already on the list." : "Couldn't save the material.");
    void load();
  }

  return (
    <div className="p-6 space-y-4 max-w-2xl">
      <Link href="/dashboard/settings" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> Settings
      </Link>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Extra work materials</CardTitle>
          <CardDescription>
            The short list the crew pick from when they record materials used on extra work. Keep it short — they can always pick Other and type it. Hide an item instead of deleting it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {notReady ? (
            <p className="text-sm text-muted-foreground">Extra work arrives with the 0144 database update, which hasn&apos;t been applied yet.</p>
          ) : !rows ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              <div className="divide-y rounded border">
                {rows.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 px-3 py-2">
                    <Input
                      aria-label="Material name"
                      defaultValue={r.name}
                      maxLength={120}
                      className={r.is_active ? "" : "text-muted-foreground"}
                      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== r.name && void update(r.id, { name: e.target.value.trim() })}
                    />
                    <Input
                      aria-label="Unit"
                      defaultValue={r.unit}
                      maxLength={20}
                      className="w-24"
                      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== r.unit && void update(r.id, { unit: e.target.value.trim() })}
                    />
                    <Button size="sm" variant="outline" onClick={() => void update(r.id, { is_active: !r.is_active })}>
                      {r.is_active ? "Hide" : "Show"}
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <Input placeholder="New material" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
                <Input aria-label="Unit" placeholder="Unit" maxLength={20} value={unit} onChange={(e) => setUnit(e.target.value)} className="w-24" />
                <Button onClick={() => void add()} disabled={saving} className="gap-1">
                  <Plus className="w-4 h-4" /> Add
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
