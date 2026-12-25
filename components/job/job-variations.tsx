"use client";

import { VARIATION_PO_MAX, cleanVariationPo, isMissingVariationPoColumn } from "@/lib/variation-po";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus, Trash2, Zap, Clock3, CheckCircle2, XCircle, ImageIcon, Paperclip } from "lucide-react";
import { formatDate } from "@/lib/date";
import { loadTechVariations } from "@/lib/variations-public";
import { isCustomVariation, variationQtyText } from "@/lib/variation-qty";
import {
  hourlyQuantity,
  hoursByVariation,
  isHourlyVariation,
  isMissingVariationColumn,
  variationHoursText,
  type VariationTimeEntry,
} from "@/lib/variation-time";
import { loadVariationLinks, type VariationLink } from "@/lib/variation-links";
import { VariationCosts, type LinkableCost } from "@/components/job/variation-costs";
import { VariationClientApproval } from "@/components/job/variation-client-approval";
import { userMessage } from "@/lib/user-message";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";

interface VariationType {
  id: string;
  name: string;
  unit: string;
  // Absent for technicians: they load variation_types_public (0028).
  rate?: number;
  auto_approve: boolean;
}

interface Variation {
  id: string;
  variation_type_id: string | null;
  custom_name: string | null;
  description: string | null;
  quantity: number;
  unit: string;
  rate: number | null;
  total_amount: number | null;
  photo_storage_path: string | null;
  attachment_storage_path: string | null;
  attachment_file_name: string | null;
  status: "auto_approved" | "pending_approval" | "approved" | "rejected";
  logged_by: string | null;
  logged_at: string | null;
  admin_notes: string | null;
  invoice_id: string | null;
  /** Charged by the hour: the office's call (0120 (draft)); null/absent = by the unit. */
  is_hourly?: boolean | null;
  /** 0140, a draft: the builder's PO number for this variation (office). Absent before 0140. */
  builder_po_number?: string | null;
  /** 0144, a draft: the extra work this came from, the office's estimate and the client's written approval. Absent before 0144. */
  extra_work_id?: string | null;
  estimated_cost_ex_gst?: number | string | null;
  client_approved_name?: string | null;
  client_approved_at?: string | null;
  client_approval_method?: string | null;
  client_approval_doc_path?: string | null;
  variation_types?: { name: string } | null;
  profiles?: { full_name: string } | null;
}

const STATUS_STYLE: Record<string, { bg: string; text: string; icon: any; label: string }> = {
  auto_approved: { bg: "bg-green-100", text: "text-green-700", icon: Zap, label: "Auto-approved" },
  pending_approval: { bg: "bg-orange-100", text: "text-orange-700", icon: Clock3, label: "Pending approval" },
  approved: { bg: "bg-blue-100", text: "text-blue-700", icon: CheckCircle2, label: "Approved" },
  rejected: { bg: "bg-red-100", text: "text-red-700", icon: XCircle, label: "Rejected" },
};

export function JobVariations({
  jobId,
  variations: initial,
  variationTypes,
  canPrice,
  currentUserId,
  onUpdate,
  highlightVariationId,
  timeEntries = [],
  linkableCosts = [],
}: {
  jobId: string;
  variations: Variation[];
  // null while the types are still loading (fetched on first open of this tab).
  variationTypes: VariationType[] | null;
  /**
   * Office/admin. Technicians never see a dollar figure here — no rates, totals
   * or pricing form (Justin, 21 Oct 2026) — and get no approve/reject/delete,
   * which the database refuses them anyway (0028).
   */
  canPrice: boolean;
  currentUserId: string;
  onUpdate: (v: Variation[]) => void;
  highlightVariationId?: string | null;
  /** The job's time entries (as the viewer reads them) — each variation's logged hours (0120 (draft)). */
  timeEntries?: VariationTimeEntry[];
  /** Office: the job's plant, expenses and supplier POs, to link to a variation (0120 (draft)). */
  linkableCosts?: LinkableCost[];
}) {
  const supabase = createClient();
  const [variations, setVariations] = useState<Variation[]>(initial);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [typeId, setTypeId] = useState<string>("custom");
  const [customName, setCustomName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [description, setDescription] = useState("");
  const [pricing, setPricing] = useState<Record<string, { rate: string; quantity: string; notes: string }>>({});
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);

  // Deep-linked from Approvals ("Price & review" -> ?variation=<id>) — scroll
  // the targeted variation into view so office doesn't have to hunt for it
  // in a long list. Runs once the list has rendered.
  useEffect(() => {
    if (highlightVariationId && highlightRef.current) {
      highlightRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightVariationId]);

  const selectedType = variationTypes?.find((t) => t.id === typeId);

  // Time logged to each variation (0120 (draft)). Hourly variations take their quantity
  // from it; every card shows it.
  const hoursBy = hoursByVariation(timeEntries);
  const variationTimeReady = timeEntries.some((e) => "variation_id" in e);

  // The office's cost links (variation_cost_links, 0120 (draft)). ready: false = the
  // table isn't there yet; the section then hides.
  const [links, setLinks] = useState<VariationLink[]>([]);
  const [linksReady, setLinksReady] = useState(false);
  const variationIdList = variations.map((v) => v.id).join(",");
  useEffect(() => {
    if (!canPrice) return;
    let live = true;
    void loadVariationLinks(supabase, variationIdList ? variationIdList.split(",") : []).then((r) => {
      if (!live) return;
      setLinksReady(r.ready && !r.error);
      setLinks(r.links);
    });
    return () => {
      live = false;
    };
    // supabase is a fresh browser client each render; the ids are the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPrice, variationIdList]);

  async function saveBuilderPo(v: Variation, raw: string) {
    const c = cleanVariationPo(raw);
    if (!c.ok) {
      toast.error(c.error);
      return;
    }
    if (c.value === (v.builder_po_number ?? null)) return;
    const { data, error } = await supabase
      .from("job_variations")
      .update({ builder_po_number: c.value })
      .eq("id", v.id)
      .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
      .single();
    if (error || !data) {
      toast.error(isMissingVariationPoColumn(error) ? "Variation PO numbers aren't switched on yet (migration 0140)." : "Couldn't save the PO number — try again.");
      return;
    }
    set(variations.map((x) => (x.id === v.id ? (data as any) : x)));
    toast.success(c.value ? `Builder's PO ${c.value} saved` : "PO number cleared");
  }

  async function setHourly(v: Variation, hourly: boolean) {
    const { data, error } = await supabase
      .from("job_variations")
      .update({ is_hourly: hourly })
      .eq("id", v.id)
      .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
      .single();
    if (error || !data) {
      toast.error(isMissingVariationColumn(error) ? "Hourly variations aren't switched on yet (migration 0120)." : "Couldn't change that — try again.");
      return;
    }
    set(variations.map((x) => (x.id === v.id ? (data as any) : x)));
  }

  /** An approved hourly variation's quantity brought up to the hours now logged (price follows the rate). */
  async function applyLoggedHours(v: Variation) {
    const qty = hourlyQuantity(hoursBy[v.id]?.hours ?? 0);
    const rate = Number(v.rate ?? 0);
    const { data, error } = await supabase
      .from("job_variations")
      .update({ quantity: qty, total_amount: Math.round(rate * qty * 100) / 100 })
      .eq("id", v.id)
      .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
      .single();
    if (error || !data) {
      toast.error("Couldn't update the quantity — try again.");
      return;
    }
    set(variations.map((x) => (x.id === v.id ? (data as any) : x)));
    toast.success(`Quantity set to ${qty} h`);
  }

  function set(updated: Variation[]) {
    setVariations(updated);
    onUpdate(updated);
  }

  async function addVariation(e: React.FormEvent) {
    e.preventDefault();
    // Custom / Other has no quantity: one lump sum the office prices.
    const qty = typeId === "custom" ? 1 : parseFloat(quantity) || 0;
    if (typeId === "custom" && !customName.trim()) {
      toast.error("Give this variation a name");
      return;
    }
    setSaving(true);
    const isStandard = !!selectedType;
    const autoApprove = !!selectedType?.auto_approve;
    const rate = selectedType?.rate ?? null;
    const unit = selectedType?.unit ?? "unit";
    const total = autoApprove && rate != null ? qty * rate : null;

    let attachmentPath: string | null = null;
    if (attachmentFile) {
      const path = `${jobId}/variations/${Date.now()}_${attachmentFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error: uploadError } = await supabase.storage.from("job-documents").upload(path, attachmentFile);
      if (uploadError) {
        toast.error(`Failed to upload attachment: ${userMessage(uploadError, "the server didn't say why")}`);
        setSaving(false);
        return;
      }
      attachmentPath = path;
    }

    // The id is made here so a technician, who cannot read the row back from
    // the priced table, can fetch it from the rate-stripped view instead.
    const id = crypto.randomUUID();
    const insert = supabase
      .from("job_variations")
      .insert({
        id,
        job_id: jobId,
        variation_type_id: isStandard ? typeId : null,
        custom_name: isStandard ? null : customName.trim(),
        description: description.trim() || null,
        quantity: qty,
        unit,
        rate: autoApprove ? rate : null,
        total_amount: total,
        status: autoApprove ? "auto_approved" : "pending_approval",
        logged_by: currentUserId,
        logged_at: new Date().toISOString(),
        attachment_storage_path: attachmentPath,
        attachment_file_name: attachmentPath ? attachmentFile!.name : null,
      });
    let data: any = null;
    let error: { message: string } | null = null;
    if (canPrice) {
      ({ data, error } = await insert
        .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
        .single());
    } else {
      ({ error } = await insert);
      if (!error) {
        const read = await loadTechVariations(supabase, { id });
        data = read.data[0] ?? null;
        if (!data) error = { message: read.error ?? "Saved, but it could not be shown — refresh the page" };
      }
    }

    setSaving(false);
    if (error || !data) {
      toast.error(userMessage(error, "Failed to add variation"));
      return;
    }
    set([data as any, ...variations]);
    setShowForm(false);
    setTypeId("custom");
    setCustomName("");
    setQuantity("");
    setDescription("");
    setAttachmentFile(null);
    toast.success(autoApprove ? "Variation auto-approved" : "Variation sent to admin for pricing");
  }

  async function viewFile(bucket: "job-photos" | "job-documents", path: string, id: string) {
    setViewingId(id);
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60);
    setViewingId(null);
    if (error || !data?.signedUrl) {
      toast.error("Couldn't open file");
      return;
    }
    window.open(data.signedUrl, "_blank");
  }

  async function priceAndApprove(v: Variation) {
    const hourly = isHourlyVariation(v);
    const defaultQty = hourly && (hoursBy[v.id]?.hours ?? 0) > 0 ? hourlyQuantity(hoursBy[v.id].hours) : v.quantity;
    const p = pricing[v.id] ?? { rate: v.rate?.toString() ?? "", quantity: "", notes: "" };
    const rate = parseFloat(p.rate) || 0;
    // A lump-sum custom variation is quantity 1; an hourly one is its hours
    // (prefilled from the time logged to it, editable).
    const qty = isCustomVariation(v) && !hourly ? 1 : parseFloat(p.quantity) || defaultQty;
    const { data, error } = await supabase
      .from("job_variations")
      .update({
        rate,
        quantity: qty,
        total_amount: Math.round(rate * qty * 100) / 100,
        status: "approved",
        approved_by: currentUserId,
        approved_at: new Date().toISOString(),
        admin_notes: p.notes || null,
      })
      .eq("id", v.id)
      .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
      .single();
    if (error || !data) {
      toast.error(userMessage(error, "Failed to approve"));
      return;
    }
    set(variations.map((x) => (x.id === v.id ? (data as any) : x)));
    toast.success("Variation approved");
  }

  async function reject(v: Variation) {
    const notes = pricing[v.id]?.notes ?? "";
    // 0120 (draft) gives a rejected variation's time back to its stage and drops its cost links.
    const logged = hoursBy[v.id];
    if (
      logged &&
      (logged.hours > 0 || logged.running > 0) &&
      !(await confirmDialog(confirmFromText(`${variationHoursText(logged)} against this variation. Rejecting it moves that time back to the stage (and unlinks its costs). Reject?`, { destructive: true })))
    ) {
      return;
    }
    const { data, error } = await supabase
      .from("job_variations")
      .update({ status: "rejected", admin_notes: notes || null, approved_by: currentUserId, approved_at: new Date().toISOString() })
      .eq("id", v.id)
      .select("*, variation_types(name), profiles!job_variations_logged_by_fkey(full_name)")
      .single();
    if (error || !data) {
      toast.error(userMessage(error, "Failed to reject"));
      return;
    }
    set(variations.map((x) => (x.id === v.id ? (data as any) : x)));
    toast.success("Variation rejected");
  }

  async function remove(id: string) {
    // A variation is billable work. Removing it from the list on a response
    // that deleted nothing hides a charge that is still in the database and
    // will still reach the invoice. PostgREST does not error on a zero-row
    // DELETE, so `count` is the only thing that distinguishes the two.
    const { error, count } = await supabase.from("job_variations").delete({ count: "exact" }).eq("id", id);
    if (error || count === 0) {
      toast.error(userMessage(error, "Could not remove this variation."));
      return;
    }
    set(variations.filter((v) => v.id !== id));
    toast.success("Variation removed");
  }

  const approvedVariations = variations.filter((v) => v.status === "auto_approved" || v.status === "approved");
  const totalApprovedValue = approvedVariations.reduce((sum, v) => sum + (Number(v.total_amount) || 0), 0);
  const unbilledVariations = approvedVariations.filter((v) => !v.invoice_id);
  const unbilledValue = unbilledVariations.reduce((sum, v) => sum + (Number(v.total_amount) || 0), 0);

  return (
    <div className="p-6 space-y-6">
      {canPrice && totalApprovedValue > 0 && (
        <Card className="border-green-100 bg-green-50/40">
          <CardContent className="pt-4 pb-4 space-y-1">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-600">Total approved variations</p>
              <p className="text-lg font-bold text-slate-800">${totalApprovedValue.toFixed(2)}</p>
            </div>
            {unbilledVariations.length > 0 && (
              <div className="flex items-center justify-between text-orange-700">
                <p className="text-xs font-medium">Not yet on an invoice ({unbilledVariations.length})</p>
                <p className="text-xs font-bold">${unbilledValue.toFixed(2)}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {variations.map((v) => {
        const s = STATUS_STYLE[v.status];
        const Icon = s.icon;
        const isHighlighted = v.id === highlightVariationId;
        return (
          <Card
            key={v.id}
            ref={isHighlighted ? highlightRef : undefined}
            className={isHighlighted ? "ring-2 ring-orange-400 border-orange-200" : undefined}
          >
            <CardContent className="pt-4 pb-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-800">{v.variation_types?.name ?? v.custom_name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {variationQtyText(v)}
                    {canPrice && v.rate != null ? ` × $${Number(v.rate).toFixed(2)}` : ""}
                    {canPrice && v.total_amount != null ? ` = $${Number(v.total_amount).toFixed(2)}` : ""}
                  </p>
                  {v.description && <p className="text-xs text-slate-400 mt-1">{v.description}</p>}
                  {v.photo_storage_path && (
                    <button
                      type="button"
                      onClick={() => viewFile("job-photos", v.photo_storage_path as string, v.id)}
                      disabled={viewingId === v.id}
                      className="text-xs text-blue-500 hover:text-blue-700 mt-1 flex items-center gap-1"
                    >
                      <ImageIcon className="w-3 h-3" /> {viewingId === v.id ? "Opening..." : "View photo"}
                    </button>
                  )}
                  {v.attachment_storage_path && (
                    <button
                      type="button"
                      onClick={() => viewFile("job-documents", v.attachment_storage_path as string, v.id)}
                      disabled={viewingId === v.id}
                      className="text-xs text-blue-500 hover:text-blue-700 mt-1 flex items-center gap-1"
                    >
                      <Paperclip className="w-3 h-3" /> {viewingId === v.id ? "Opening..." : (v.attachment_file_name ?? "View attachment")}
                    </button>
                  )}
                  {v.profiles?.full_name && (
                    <p className="text-xs text-slate-400 mt-1">
                      Logged by {v.profiles.full_name}
                      {v.logged_at ? ` · ${formatDate(v.logged_at)}` : ""}
                    </p>
                  )}
                  {v.admin_notes && <p className="text-xs text-slate-500 mt-1 italic">Office note: {v.admin_notes}</p>}
                  {variationTimeReady && (
                    <p className={`text-xs mt-1 ${hoursBy[v.id] ? "text-amber-700 font-medium" : "text-slate-400"}`}>
                      {variationHoursText(hoursBy[v.id])}
                      {isHourlyVariation(v) ? " · charged by the hour" : ""}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${s.bg} ${s.text}`}>
                    <Icon className="w-3.5 h-3.5" />
                    {s.label}
                  </span>
                  {canPrice && (v.status === "auto_approved" || v.status === "approved") && (
                    <span
                      className={`text-xs font-medium px-2.5 py-1 rounded-full ${v.invoice_id ? "bg-slate-100 text-slate-500" : "bg-orange-100 text-orange-700"}`}
                    >
                      {v.invoice_id ? "Billed" : "Unbilled"}
                    </span>
                  )}
                  {canPrice && (
                    <button aria-label="Remove this variation" onClick={() => remove(v.id)} className="text-slate-300 hover:text-red-400 transition-colors">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {canPrice && variationTimeReady && v.status !== "rejected" && (
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={isHourlyVariation(v)} onChange={(e) => setHourly(v, e.target.checked)} />
                    Charged by the hour (quantity = hours logged)
                  </label>
                  {(v.status === "approved" || v.status === "auto_approved") &&
                    isHourlyVariation(v) &&
                    !v.invoice_id &&
                    v.rate != null &&
                    hoursBy[v.id] &&
                    hourlyQuantity(hoursBy[v.id].hours) !== Number(v.quantity) && (
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => applyLoggedHours(v)}>
                        Set quantity to {hourlyQuantity(hoursBy[v.id].hours)} h logged
                      </Button>
                    )}
                </div>
              )}

              {canPrice && "builder_po_number" in v && v.status !== "rejected" && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <label htmlFor={`vpo-${v.id}`}>Builder&apos;s PO for this variation</label>
                  <input
                    id={`vpo-${v.id}`}
                    key={`${v.id}-${v.builder_po_number ?? ""}`}
                    defaultValue={v.builder_po_number ?? ""}
                    maxLength={VARIATION_PO_MAX}
                    placeholder="e.g. 4501-V2"
                    className="h-8 w-40 rounded-md border border-input bg-background px-2 text-sm"
                    onBlur={(e) => saveBuilderPo(v, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                  />
                  <span className="text-slate-400">Used as the Customer PO when it&apos;s invoiced.</span>
                </div>
              )}

              {canPrice && "client_approved_at" in v && (
                <VariationClientApproval
                  v={v}
                  onSaved={(patch) => set(variations.map((x) => (x.id === v.id ? { ...x, ...patch } : x)))}
                />
              )}

              {canPrice && linksReady && (
                <VariationCosts
                  variationId={v.id}
                  rejected={v.status === "rejected"}
                  links={links}
                  candidates={linkableCosts}
                  onChange={setLinks}
                />
              )}

              {canPrice && v.status === "pending_approval" && (
                <div className={`border-t pt-3 grid ${isCustomVariation(v) && !isHourlyVariation(v) ? "grid-cols-2" : "grid-cols-3"} gap-2 items-end`}>
                  {(!isCustomVariation(v) || isHourlyVariation(v)) && (
                    <div className="space-y-1">
                      <Label className="text-xs">{isHourlyVariation(v) ? "Hours" : "Quantity"}</Label>
                      <Input
                        className="h-8 text-sm"
                        key={`${v.id}-${isHourlyVariation(v) ? hoursBy[v.id]?.hours ?? 0 : "q"}`}
                        defaultValue={isHourlyVariation(v) && (hoursBy[v.id]?.hours ?? 0) > 0 ? hourlyQuantity(hoursBy[v.id].hours) : v.quantity}
                        onChange={(e) => setPricing((p) => ({ ...p, [v.id]: { ...(p[v.id] ?? { rate: "", quantity: "", notes: "" }), quantity: e.target.value } }))}
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs">{isHourlyVariation(v) ? "Rate ($/h ex GST)" : isCustomVariation(v) ? "Price ($ ex GST)" : "Rate ($)"}</Label>
                    <Input
                      className="h-8 text-sm"
                      type="number"
                      step="0.01"
                      onChange={(e) => setPricing((p) => ({ ...p, [v.id]: { ...(p[v.id] ?? { rate: "", quantity: "", notes: "" }), rate: e.target.value } }))}
                      placeholder="Price from cost sheet"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" className="gap-1.5 bg-green-600 hover:bg-green-700 flex-1" onClick={() => priceAndApprove(v)}>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1.5 border-red-200 text-red-600 hover:bg-red-50 flex-1" onClick={() => reject(v)}>
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      {variations.length === 0 && !showForm && (
        <Card>
          <CardContent className="py-10 text-center text-slate-400 text-sm">No variations logged for this job yet.</CardContent>
        </Card>
      )}

      {showForm ? (
        <Card>
          <CardHeader><CardTitle className="text-base">New Variation</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={addVariation} className="space-y-4">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={typeId} onValueChange={(v) => setTypeId(v ?? "custom")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">Custom / Other (needs office approval)</SelectItem>
                    {variationTypes === null && (
                      <SelectItem value="__loading" disabled>Loading standard types...</SelectItem>
                    )}
                    {(variationTypes ?? []).map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                        {canPrice && t.rate != null ? ` — $${Number(t.rate).toFixed(2)}/${t.unit}` : ` (${t.unit})`}
                        {t.auto_approve ? " (auto-approve)" : " (needs approval)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {typeId === "custom" && (
                <div className="space-y-1.5">
                  <Label>Name *</Label>
                  <Input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Extra trenching due to rock" />
                </div>
              )}
              {typeId !== "custom" && (
                <div className="space-y-1.5">
                  <Label>Quantity {selectedType ? `(${selectedType.unit})` : ""}</Label>
                  <Input type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" />
                </div>
              )}
              <div className="space-y-1.5">
                <Label>Description</Label>
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What happened on site..." rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label>Supporting file (optional)</Label>
                <p className="text-xs text-slate-400">Attach a supplier quote/invoice PDF or photo backing this variation</p>
                <FileDropzone file={attachmentFile} onFileChange={setAttachmentFile} accept=".pdf,.png,.jpg,.jpeg" hint="PDF, PNG or JPG" />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
                <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Add Variation"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Button variant="outline" className="gap-2" onClick={() => setShowForm(true)}>
          <Plus className="w-4 h-4" /> Add Variation
        </Button>
      )}
    </div>
  );
}
