"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { userMessage } from "@/lib/user-message";
import { formatDate, dateKeyInBusinessTZ } from "@/lib/date";
import { CLIENT_APPROVAL_METHODS, clientApprovalMethodLabel } from "@/lib/extra-work-office";
import { Paperclip } from "lucide-react";

// The client's written approval of a variation (0144, a draft) — office only.
// Who approved it, when and how, and optionally the document. Saved through
// PATCH /api/variations/[id]/client-approval (as the caller; the document goes
// to a money-shaped path hidden from technicians).

export interface ClientApprovalFields {
  id: string;
  extra_work_id?: string | null;
  estimated_cost_ex_gst?: number | string | null;
  client_approved_name?: string | null;
  client_approved_at?: string | null;
  client_approval_method?: string | null;
  client_approval_doc_path?: string | null;
  status: string;
}

export function VariationClientApproval({ v, onSaved }: { v: ClientApprovalFields; onSaved: (patch: Partial<Omit<ClientApprovalFields, "status" | "id">>) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(v.client_approved_name ?? "");
  const [date, setDate] = useState(v.client_approved_at ?? dateKeyInBusinessTZ(new Date()));
  const [method, setMethod] = useState(v.client_approval_method ?? "email");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const recorded = !!v.client_approved_at;
  const fromExtraWork = !!v.extra_work_id;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error("Who approved it? Enter their name.");
    setSaving(true);
    try {
      const body = new FormData();
      body.append("name", name.trim());
      body.append("date", date);
      body.append("method", method);
      if (file) body.append("file", file);
      const res = await fetch(`/api/variations/${v.id}/client-approval`, { method: "PATCH", body });
      const json = (await res.json().catch(() => ({}))) as { error?: string; variation?: Partial<Omit<ClientApprovalFields, "status" | "id">> };
      if (!res.ok) throw new Error(json.error ?? "Couldn't save the client's approval.");
      onSaved(json.variation ?? {});
      setOpen(false);
      setFile(null);
      toast.success("Client's approval recorded");
    } catch (err) {
      toast.error(userMessage(err, "Couldn't save the client's approval."));
    } finally {
      setSaving(false);
    }
  }

  async function viewDoc() {
    const res = await fetch(`/api/variations/${v.id}/client-approval`);
    const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !json.url) return toast.error(userMessage(json.error, "Couldn't open the document."));
    window.open(json.url, "_blank");
  }

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        {fromExtraWork && <span className="rounded-full bg-violet-100 px-2 py-0.5 font-medium text-violet-800">From extra work</span>}
        {v.estimated_cost_ex_gst != null && <span className="text-muted-foreground">Estimated cost ${Number(v.estimated_cost_ex_gst).toFixed(2)} ex GST</span>}
        {recorded ? (
          <span className="text-green-700">
            Client approved in writing: {v.client_approved_name} · {formatDate(v.client_approved_at as string)} · {clientApprovalMethodLabel(v.client_approval_method)}
          </span>
        ) : (
          fromExtraWork && v.status !== "rejected" && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">Waiting on client approval</span>
        )}
        {v.client_approval_doc_path && (
          <button type="button" onClick={() => void viewDoc()} className="inline-flex items-center gap-1 text-blue-600 hover:underline">
            <Paperclip className="w-3 h-3" /> Approval document
          </button>
        )}
        {v.status !== "rejected" && !open && (
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen(true)}>
            {recorded ? "Change client's approval" : "Record client's written approval"}
          </Button>
        )}
      </div>
      {open && (
        <form onSubmit={save} className="grid gap-2 rounded-md border bg-card p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`ca-name-${v.id}`} className="text-xs">Who approved it</Label>
            <Input id={`ca-name-${v.id}`} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam (site supervisor)" />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`ca-date-${v.id}`} className="text-xs">Date</Label>
            <Input id={`ca-date-${v.id}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`ca-method-${v.id}`} className="text-xs">How</Label>
            <select
              id={`ca-method-${v.id}`}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {CLIENT_APPROVAL_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`ca-file-${v.id}`} className="text-xs">Document (optional — PDF or photo)</Label>
            <Input id={`ca-file-${v.id}`} type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
