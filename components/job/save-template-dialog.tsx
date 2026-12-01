"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ClipboardList } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TEMPLATE_NAME_MAX, TITLE_PATTERN_MAX } from "@/lib/job-templates";

interface Props {
  jobId: string;
  jobTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * "Save as template" (job templates, 1 Dec 2026): a job template from this
 * job — its customer, type, priority, description and the PO lines tagged
 * with a company cost centre (hours and amounts). Office/admin (the page shows
 * the button to them; POST /api/jobs/[id]/save-as-template checks).
 */
export function SaveTemplateDialog({ jobId, jobTitle, open, onOpenChange }: Props) {
  const [name, setName] = useState("");
  const [titlePattern, setTitlePattern] = useState("");
  const [includeCustomer, setIncludeCustomer] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(jobTitle.slice(0, TEMPLATE_NAME_MAX));
    setTitlePattern("{site}");
    setIncludeCustomer(true);
    setSavedId(null);
  }, [open, jobTitle]);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/save-as-template`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: crypto.randomUUID(), name, titlePattern, includeCustomer }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.id !== "string") {
        toast.error(typeof data.error === "string" ? data.error : "Couldn't save the template. Try again.");
        return;
      }
      if (data.skipped > 0) toast.warning(`${data.skipped} PO line${data.skipped === 1 ? " has" : "s have"} no company cost centre and ${data.skipped === 1 ? "was" : "were"} left out.`);
      else toast.success("Template saved");
      setSavedId(data.id);
    } catch {
      toast.error("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save as job template</DialogTitle>
          <DialogDescription>
            Keeps this job&apos;s customer, type, priority, description and its cost-centre lines (hours and amounts) for New Job. The site,
            dates, crew, time and everything else stay with this job.
          </DialogDescription>
        </DialogHeader>
        {savedId ? (
          <p className="text-sm text-slate-700">
            Saved. Pick it on New Job under &ldquo;Start from template&rdquo;, or{" "}
            <Link href="/dashboard/settings/job-templates" className="underline">edit it in Settings</Link>.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="tpl-save-name">Template name</Label>
              <Input id="tpl-save-name" value={name} maxLength={TEMPLATE_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Luxton — standard lot" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tpl-save-title">Title pattern</Label>
              <Input id="tpl-save-title" value={titlePattern} maxLength={TITLE_PATTERN_MAX} onChange={(e) => setTitlePattern(e.target.value)} placeholder="{site} — Sewer & Stormwater" />
              <p className="text-xs text-slate-400">{"{site}"} becomes the new job&apos;s site, {"{customer}"} its customer.</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={includeCustomer} onChange={(e) => setIncludeCustomer(e.target.checked)} />
              Keep this job&apos;s customer on the template
            </label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>{savedId ? "Close" : "Cancel"}</Button>
          {!savedId && (
            <Button onClick={save} disabled={saving || name.trim() === ""} className="gap-1.5">
              <ClipboardList className="w-4 h-4" />
              {saving ? "Saving…" : "Save template"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
