"use client";

import { summariseStageHours } from "@/lib/stage-hours";
import { LinkToMistakeButton } from "@/components/mistakes/link-to-mistake-button";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus, Pencil, Trash2, Navigation, MapPin, Loader2, ShoppingCart, X, FileText } from "lucide-react";
import { nextJobPoNumber } from "@/lib/job-po-number";
import { siteOneLine, type JobSiteParts } from "@/lib/job-site";
import { lineInputFromSaved, planBuilderPo, planBuilderPoEdit, planBuilderPoLines, type BuilderPoLineInput, type CostCentreOption } from "@/lib/builder-po";
import { BuilderPoLines, blankLine, type StageOption } from "@/components/job/builder-po-lines";
import { SupplierPicker, OTHER_SUPPLIER } from "@/components/job/supplier-picker";
import { recentSupplierIds } from "@/lib/supplier-picker";
import { poInvoiceState, type PoInvoiceRef } from "@/lib/po-invoice";
import { attachCredits } from "@/lib/credit-notes-read";
import { creditTotals, loadOrderCredits, type VendorOrderCredit } from "@/lib/vendor-order-credits";
import { userMessage } from "@/lib/user-message";

interface CostCenter {
  id: string;
  name: string;
  cost_centre_id?: string | null;
  code: string | null;
  allocated_amount: number;
  allocated_hours: number;
  sort_order?: number | null;
  /** Marked complete from site or here (0095). */
  completed_at?: string | null;
}

interface PurchaseOrder {
  id: string;
  po_number: string;
  client_reference: string | null;
  site_address: string | null;
  site_lat: number | null;
  site_lng: number | null;
  total_value: number;
  total_hours: number;
  po_cost_centers: CostCenter[];
}

const OVERTIME_LABELS: Record<string, string> = {
  unexpected_issue: "Unexpected issue",
  difficult_site: "Difficult site",
  training_needed: "Training needed",
  other: "Other",
};

interface VendorOrder {
  id: string;
  cost_center_id: string;
  job_id: string;
  po_number: string;
  vendor_name: string;
  order_number: string | null;
  description: string | null;
  amount: number;
  gst_amount: number;
  status: "ordered" | "received" | "cancelled";
  order_date: string | null;
  notes: string | null;
  supplier_email?: string | null;
  emailed_at?: string | null;
  required_by?: string | null;
  delivery_address?: string | null;
  vendor_order_items?: { description: string; quantity: number; sort_order: number }[];
  profiles?: { full_name: string } | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  invoice_storage_path?: string | null;
  xero_bill_id?: string | null;
  delivered_at?: string | null;
  /** 0124, drafted: the invoice was filled in from an email and nobody has checked it yet. */
  invoice_needs_check?: boolean;
}

interface ExpenseForAgg {
  cost_center_id: string | null;
  amount: number;
}

interface TimeEntryForAgg {
  cost_center_id: string | null;
  hours: number | null;
  entry_type?: "work" | "travel";
  clock_in?: string | null;
  variation_id?: string | null;
  extra_work_id?: string | null;
}

interface Props {
  jobId: string;
  jobNumber: number;
  customerName: string | null;
  site: (JobSiteParts & { site_lat?: number | null; site_lng?: number | null }) | null;
  pos: PurchaseOrder[];
  totalHoursLogged: number;
  onUpdate: (pos: PurchaseOrder[]) => void;
  overtimeReason?: string | null;
  overtimeCategory?: string | null;
  expenses: ExpenseForAgg[];
  timeEntries: TimeEntryForAgg[];
  vendorOrders: VendorOrder[];
  onVendorOrdersUpdate: (vendorOrders: VendorOrder[]) => void;
}

const VENDOR_ORDER_STATUS_LABELS: Record<VendorOrder["status"], string> = {
  ordered: "Ordered",
  received: "Received",
  cancelled: "Cancelled",
};

const VENDOR_ORDER_STATUS_COLORS: Record<VendorOrder["status"], string> = {
  ordered: "bg-amber-100 text-amber-700",
  received: "bg-green-100 text-green-700",
  cancelled: "bg-slate-100 text-slate-400 line-through",
};

const BLANK_VO_FORM = { supplier_id: "", other_name: "", order_date: "", notes: "" };

function progressColor(pct: number) {
  if (pct >= 95) return "bg-red-500";
  if (pct >= 75) return "bg-orange-400";
  return "bg-green-500";
}

export function JobPO({ jobId, jobNumber, customerName, site, pos: initialPos, totalHoursLogged, onUpdate, overtimeReason, overtimeCategory, expenses, timeEntries, vendorOrders: initialVendorOrders, onVendorOrdersUpdate }: Props) {
  const supabase = createClient();
  const [pos, setPos] = useState<PurchaseOrder[]>(initialPos);
  const [vendorOrders, setVendorOrders] = useState<VendorOrder[]>(initialVendorOrders);
  const [voFormOpenFor, setVoFormOpenFor] = useState<string | null>(null);
  const [voSaving, setVoSaving] = useState(false);
  // Supplier picked from our list (0087), or OTHER_SUPPLIER plus a typed name.
  // No amount and no order number: the price comes from the supplier's invoice
  // and the PO number is assigned by the database (0085).
  const [voForm, setVoForm] = useState(BLANK_VO_FORM);
  const [showForm, setShowForm] = useState(false);
  // The PO being edited in place; the form state below is shared with "new".
  const [editingPoId, setEditingPoId] = useState<string | null>(null);
  const [geocoding, setGeocoding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newPO, setNewPO] = useState({ po_number: "", client_reference: "", site_address: "" });
  // The builder's PO value and its split across company cost centres
  // (lib/builder-po.ts; Justin, 31 Oct 2026).
  const [poValue, setPoValue] = useState("");
  const [poLines, setPoLines] = useState<BuilderPoLineInput[]>([blankLine()]);
  const [costCentreOptions, setCostCentreOptions] = useState<CostCentreOption[]>([]);
  const [costCentresFailed, setCostCentresFailed] = useState(false);
  const [geocoded, setGeocoded] = useState<{ lat: number; lng: number; display: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const [stages, setStages] = useState<StageOption[]>([]);
  const [addLinesFor, setAddLinesFor] = useState<string | null>(null);
  // The supplier's invoice for one order, entered against its PO (0089).
  const [invoiceFor, setInvoiceFor] = useState<string | null>(null);
  const [invoiceForm, setInvoiceForm] = useState({ number: "", date: "", amount: "" });
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [addLines, setAddLines] = useState<BuilderPoLineInput[]>([blankLine()]);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string; pinOrder: number | null }[]>([]);
  const [recentSuppliers, setRecentSupplierIds] = useState<string[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  // Docket photos the crew took against each order (0093). A failed read just
  // shows no docket links.
  const [dockets, setDockets] = useState<Record<string, string[]>>({});

  // The job's invoices, to show which POs are already invoiced (Emma, 25 Nov
  // 2026). A failed read shows every PO as not invoiced, as before.
  const [poInvoices, setPoInvoices] = useState<PoInvoiceRef[]>([]);
  useEffect(() => {
    supabase
      .from("invoices")
      .select("id, invoice_number, subtotal, status, customer_po")
      .eq("job_id", jobId)
      .then(async ({ data, error }) => {
        if (error) { console.error("PO invoices load failed:", error); return; }
        // Credit notes to the builder (0139, a draft until applied) come off what each invoice counts for.
        setPoInvoices(await attachCredits(supabase, (data ?? []) as PoInvoiceRef[]));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  // Supplier credit notes under each order (0125, a draft until applied; added from Supplier POs →
  // Emailed supplier invoices). None before 0125; a failed read shows none.
  const [credits, setCredits] = useState<VendorOrderCredit[]>([]);
  const orderIdKey = vendorOrders.map(v => v.id).join(",");
  useEffect(() => {
    let live = true;
    void loadOrderCredits(supabase, orderIdKey ? orderIdKey.split(",") : []).then(r => {
      if (!live) return;
      if (r.error) console.error("supplier credits load failed:", r.error);
      setCredits(r.credits);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderIdKey]);

  async function openCreditFile(path: string) {
    const { data } = await supabase.storage.from("job-documents").createSignedUrl(path, 60);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
    else toast.error("Couldn't open the credit note");
  }

  useEffect(() => {
    supabase
      .from("job_photos")
      .select("vendor_order_id, storage_path")
      .eq("job_id", jobId)
      .not("vendor_order_id", "is", null)
      .order("created_at")
      .then(({ data, error }) => {
        if (error) return;
        const byOrder: Record<string, string[]> = {};
        for (const p of (data ?? []) as { vendor_order_id: string; storage_path: string }[]) {
          (byOrder[p.vendor_order_id] ??= []).push(p.storage_path);
        }
        setDockets(byOrder);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  useEffect(() => {
    supabase
      .from("cost_center_templates")
      .select("name, cost_centre_id")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setStages((data as StageOption[]) ?? []));
    supabase
      .from("cost_centres")
      .select("id, name")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data, error }) => {
        if (error) console.error("cost centres load failed:", error);
        setCostCentresFailed(!!error);
        setCostCentreOptions((data as CostCentreOption[]) ?? []);
      });
    loadSupplierPicker();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The supplier picker's list: each supplier's place in the Pinned group
  // (0097; a database without pin_order (42703)
  // shows none pinned), and the
  // Recent group from the newest POs on every job — this user's first, then
  // the company's (lib/supplier-picker.ts). A failed recent read just leaves
  // Recent out.
  async function loadSupplierPicker() {
    const [{ data: auth }, recent] = await Promise.all([
      supabase.auth.getUser(),
      supabase
        .from("vendor_orders")
        .select("supplier_id, vendor_name, entered_by, created_at")
        .order("created_at", { ascending: false })
        .limit(300),
    ]);
    const userId = auth.user?.id ?? null;
    setMyId(userId);
    const read = (cols: string) => supabase.from("suppliers").select(cols).eq("is_active", true).order("name");
    let { data, error } = await read("id, name, pin_order");
    if (error?.code === "42703") ({ data, error } = await read("id, name"));
    const list = ((data ?? []) as unknown as { id: string; name: string; pin_order?: number | null }[]).map((s) => ({
      id: s.id,
      name: s.name,
      pinOrder: s.pin_order ?? null,
    }));
    setSuppliers(list);
    if (recent.error) return;
    const uses = (recent.data ?? []).map((o) => ({
      supplierId: o.supplier_id,
      vendorName: o.vendor_name,
      enteredBy: o.entered_by,
      createdAt: o.created_at,
    }));
    setRecentSupplierIds(recentSupplierIds(uses, list, userId));
  }

  function fieldErr(field: string) {
    return errors[field] ? "border-red-500 focus-visible:ring-red-500" : "";
  }

  // A new PO starts filled in from the job: the next number (4321-1, -2, ...),
  // the client, and the site, already pinned when the site has coordinates.
  // All three stay editable.
  function openNewPO() {
    const address = siteOneLine(site);
    setNewPO({
      po_number: nextJobPoNumber(jobNumber, pos.map(p => p.po_number)),
      client_reference: customerName ?? "",
      site_address: address,
    });
    setGeocoded(
      address && site?.site_lat != null && site?.site_lng != null
        ? { lat: Number(site.site_lat), lng: Number(site.site_lng), display: address }
        : null
    );
    setPoValue("");
    setPoLines([blankLine()]);
    setErrors({});
    setEditingPoId(null);
    setShowForm(true);
  }

  // Edit an existing PO in place (Justin, Nov 2026: "can't edit, only
  // delete"). Uses the same form state as a new PO; only one is open at a time.
  function openEditPO(po: PurchaseOrder) {
    setNewPO({
      po_number: po.po_number ?? "",
      client_reference: po.client_reference ?? "",
      site_address: po.site_address ?? "",
    });
    setGeocoded(
      po.site_address && po.site_lat != null && po.site_lng != null
        ? { lat: Number(po.site_lat), lng: Number(po.site_lng), display: po.site_address }
        : null
    );
    setPoValue(Number(po.total_value || 0).toFixed(2));
    const saved = [...(po.po_cost_centers ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    setPoLines(saved.length > 0 ? saved.map((l) => lineInputFromSaved(l, costCentreOptions)) : [blankLine()]);
    setErrors({});
    setShowForm(false);
    setAddLinesFor(null);
    setEditingPoId(po.id);
  }

  function closePoForm() {
    setShowForm(false);
    setEditingPoId(null);
    setNewPO({ po_number: "", client_reference: "", site_address: "" });
    setGeocoded(null);
    setPoValue("");
    setPoLines([blankLine()]);
    setErrors({});
  }

  // Why a saved line can't be removed: something on the job points at it.
  // Supplier orders would be deleted with it (0061 cascades); time and
  // expenses would silently lose their cost centre.
  function linesInUse(po: PurchaseOrder): Record<string, string> {
    const inUse: Record<string, string> = {};
    for (const l of po.po_cost_centers ?? []) {
      if ((vendorOrdersByCostCenter[l.id] ?? []).length > 0) inUse[l.id] = "it has supplier orders against it.";
      else if ((hoursByCostCenter[l.id] ?? 0) > 0) inUse[l.id] = "time is logged against it.";
      else if ((spentByCostCenter[l.id] ?? 0) > 0) inUse[l.id] = "expenses are recorded against it.";
    }
    return inUse;
  }

  // Saves the Edit form: lines updated by id, new ones inserted, removed ones
  // deleted, then the PO itself. Not atomic, so any failure closes the form
  // and re-reads the PO from the server to show what was actually saved.
  async function savePOEdit(po: PurchaseOrder) {
    if (!newPO.po_number.trim()) { setErrors({ po_number: true }); return; }
    const planned = planBuilderPoEdit(
      { poNumber: newPO.po_number, value: poValue, lines: poLines },
      po.po_cost_centers ?? [],
      costCentreOptions,
      linesInUse(po)
    );
    if (!planned.ok) { toast.error(planned.error); return; }
    const { updates, inserts, deletes, value, totalHours, unallocated } = planned.edit;
    setSaving(true);
    try {
      // Re-check on the server: a technician may have raised a supplier
      // order against a line since this page loaded.
      if (deletes.length > 0) {
        const { data: orders, error: ordersError } = await supabase
          .from("vendor_orders")
          .select("cost_center_id")
          .in("cost_center_id", deletes)
          .limit(1);
        if (ordersError) { toast.error("Couldn't check the PO's supplier orders. Nothing was changed."); return; }
        if ((orders ?? []).length > 0) {
          const name = (po.po_cost_centers ?? []).find((l) => l.id === orders![0].cost_center_id)?.name ?? "A cost centre";
          toast.error(`${name} can't be removed: it has supplier orders against it. Set its amount to $0 instead.`);
          return;
        }
      }
      let failed = false;
      const updateResults = await Promise.all(
        updates.map(({ id, ...row }) =>
          supabase.from("po_cost_centers").update(row, { count: "exact" }).eq("id", id).eq("po_id", po.id)
        )
      );
      if (updateResults.some((r) => r.error || r.count === 0)) failed = true;
      if (!failed && inserts.length > 0) {
        const { error } = await supabase.from("po_cost_centers").insert(inserts.map((l) => ({ ...l, po_id: po.id })));
        if (error) failed = true;
      }
      if (!failed && deletes.length > 0) {
        const { error, count } = await supabase
          .from("po_cost_centers")
          .delete({ count: "exact" })
          .in("id", deletes)
          .eq("po_id", po.id);
        if (error || count !== deletes.length) failed = true;
      }
      if (!failed) {
        const { error, count } = await supabase
          .from("purchase_orders")
          .update(
            {
              po_number: newPO.po_number.trim(),
              client_reference: newPO.client_reference.trim() || null,
              site_address: newPO.site_address.trim() || null,
              site_lat: geocoded?.lat ?? null,
              site_lng: geocoded?.lng ?? null,
              total_value: value,
              total_hours: totalHours,
            },
            { count: "exact" }
          )
          .eq("id", po.id);
        if (error || count === 0) failed = true;
      }
      await refreshPO(po.id);
      closePoForm();
      if (failed) {
        toast.error("Some of the PO's changes didn't save. Check it and try again.");
        return;
      }
      toast.success(unallocated > 0 ? "PO updated — part of its value isn't split yet" : "PO updated");
    } catch {
      closePoForm();
      refreshPO(po.id).catch(() => {});
      toast.error("Couldn't reach the server. Check your connection, then check the PO.");
    } finally {
      setSaving(false);
    }
  }

  async function geocodeAddress() {
    if (!newPO.site_address.trim()) return;
    setGeocoding(true);
    try {
      const res = await fetch(`/api/geocode?address=${encodeURIComponent(newPO.site_address)}`);
      const data = await res.json();
      if (res.ok) {
        setGeocoded(data);
        toast.success("Address confirmed");
      } else {
        toast.error("Address not found — check the address and try again");
      }
    } catch {
      toast.error("Geocoding failed");
    }
    setGeocoding(false);
  }

  async function savePO() {
    if (!newPO.po_number.trim()) { setErrors({ po_number: true }); return; }
    const planned = planBuilderPo({ value: poValue, lines: poLines }, costCentreOptions);
    if (!planned.ok) { toast.error(planned.error); return; }
    setSaving(true);

    const { data: po, error } = await supabase.from("purchase_orders").insert({
      job_id: jobId,
      po_number: newPO.po_number.trim(),
      client_reference: newPO.client_reference || null,
      site_address: newPO.site_address || null,
      site_lat: geocoded?.lat ?? null,
      site_lng: geocoded?.lng ?? null,
      total_value: planned.po.value,
      total_hours: planned.po.totalHours,
    }).select().single();

    if (error || !po) { toast.error("Failed to save PO"); setSaving(false); return; }

    if (planned.po.lines.length > 0) {
      const { error: centersError } = await supabase.from("po_cost_centers").insert(
        planned.po.lines.map((l) => ({ ...l, po_id: po.id }))
      );

      // Cost centres carry the allocated dollars and hours this PO is measured
      // against, so a PO saved without them reports zero allocation and every
      // budget figure derived from it is wrong. The PO itself is real, so the
      // message says so rather than pretending nothing was written.
      if (centersError) {
        console.error("po_cost_centers insert failed:", centersError);
        await refreshPO(po.id);
        closePoForm();
        toast.error("Purchase order saved, but its cost centres didn't. Use Edit on the PO to add them.");
        setSaving(false);
        return;
      }
    }

    await refreshPO(po.id);
    closePoForm();
    toast.success(planned.po.unallocated > 0 ? "Purchase order saved — part of its value isn't split yet" : "Purchase order saved");
    setSaving(false);
  }

  // Re-reads one PO with its lines and puts it in place (or on the end).
  async function refreshPO(poId: string) {
    const { data: freshPO } = await supabase
      .from("purchase_orders")
      .select("*, po_cost_centers(*)")
      .eq("id", poId)
      .single();
    if (!freshPO) return;
    const fresh = freshPO as PurchaseOrder;
    const updated = pos.some((p) => p.id === poId) ? pos.map((p) => (p.id === poId ? fresh : p)) : [...pos, fresh];
    setPos(updated);
    onUpdate(updated);
  }

  // Tags an existing line with a company cost centre — mostly Simpro lines the
  // 0087 keyword match couldn't place.
  async function setLineCostCentre(lineId: string, poId: string, costCentreId: string) {
    const { error, count } = await supabase
      .from("po_cost_centers")
      .update({ cost_centre_id: costCentreId || null }, { count: "exact" })
      .eq("id", lineId);
    if (error || count === 0) { toast.error("Couldn't set the cost centre."); return; }
    await refreshPO(poId);
  }

  // The PO's value as the builder wrote it. Lines are not touched.
  async function setPOValue(po: PurchaseOrder, raw: string) {
    const value = Math.round((Number(raw.replace(/[$,\s]/g, "")) || 0) * 100) / 100;
    if (value === Number(po.total_value)) return;
    const { error, count } = await supabase
      .from("purchase_orders")
      .update({ total_value: value }, { count: "exact" })
      .eq("id", po.id);
    if (error || count === 0) { toast.error("Couldn't change the PO value."); return; }
    await refreshPO(po.id);
  }

  // Adds split lines to a PO that already exists (a quote total to split, or
  // a stage the builder added).
  async function saveAddedLines(po: PurchaseOrder) {
    const planned = planBuilderPoLines(addLines, costCentreOptions);
    if (!planned.ok) { toast.error(planned.error); return; }
    if (planned.lines.length === 0) { setAddLinesFor(null); return; }
    const start = po.po_cost_centers?.length ?? 0;
    const { error } = await supabase.from("po_cost_centers").insert(
      planned.lines.map((l, i) => ({ ...l, po_id: po.id, sort_order: start + i }))
    );
    if (error) { toast.error("Couldn't add the cost centres."); return; }
    const hours = Number(po.total_hours || 0) + planned.totalHours;
    if (planned.totalHours > 0) {
      // The lines are saved either way; only the PO's hours total would be stale.
      const { error: hoursError } = await supabase.from("purchase_orders").update({ total_hours: hours }).eq("id", po.id);
      if (hoursError) toast.error("Cost centres added, but the PO's hours total didn't update.");
    }
    setAddLinesFor(null);
    setAddLines([blankLine()]);
    await refreshPO(po.id);
  }

  async function deletePO(poId: string) {
    // No error for a DELETE that matches nothing, so `count` is what
    // distinguishes "removed" from "refused" — and this row is what the job's
    // budget is measured against.
    const { error, count } = await supabase
      .from("purchase_orders")
      .delete({ count: "exact" })
      .eq("id", poId);
    if (error || count === 0) {
      toast.error(userMessage(error, "Could not remove this purchase order."));
      return;
    }
    const updated = pos.filter(p => p.id !== poId);
    setPos(updated);
    onUpdate(updated);
    toast.success("PO removed");
  }

  async function saveVendorOrder(costCenterId: string) {
    // A supplier from the list links the order to that account (0087); "Other"
    // is a one-off, kept by name only.
    const picked = voForm.supplier_id === OTHER_SUPPLIER ? null : suppliers.find((s) => s.id === voForm.supplier_id) ?? null;
    const name = picked?.name ?? (voForm.supplier_id === OTHER_SUPPLIER ? voForm.other_name.trim() : "");
    if (!name) { toast.error(voForm.supplier_id === OTHER_SUPPLIER ? "Type the supplier's name" : "Choose a supplier"); return; }
    setVoSaving(true);
    const { data, error } = await supabase.from("vendor_orders").insert({
      cost_center_id: costCenterId,
      job_id: jobId,
      vendor_name: name,
      supplier_id: picked?.id ?? null,
      // Who raised it — the picker's Recent group is worked out from this.
      entered_by: myId ?? undefined,
      amount: 0,
      order_date: voForm.order_date || null,
      notes: voForm.notes.trim() || null,
    }).select("*, vendor_order_items(description, quantity, sort_order), profiles!vendor_orders_entered_by_fkey(full_name)").single();

    if (error || !data) { toast.error("Failed to raise the PO"); setVoSaving(false); return; }

    const order = data as VendorOrder;
    const updated = [order, ...vendorOrders];
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
    if (picked) setRecentSupplierIds(prev => [picked.id, ...prev.filter(id => id !== picked.id)]);
    setVoFormOpenFor(null);
    setVoForm(BLANK_VO_FORM);
    toast.success(`${order.po_number} raised for ${order.vendor_name} — give the supplier this number`);
    setVoSaving(false);
  }

  async function updateVendorOrderStatus(id: string, status: VendorOrder["status"]) {
    const { error } = await supabase.from("vendor_orders").update({ status }).eq("id", id);
    if (error) { toast.error("Failed to update status"); return; }
    const updated = vendorOrders.map(v => v.id === id ? { ...v, status } : v);
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
  }

  async function updateVendorOrder(id: string, patch: { amount: number }) {
    const { error } = await supabase.from("vendor_orders").update(patch).eq("id", id);
    if (error) { toast.error("Failed to update order"); return; }
    const updated = vendorOrders.map(v => v.id === id ? { ...v, ...patch } : v);
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
  }

  function openInvoice(vo: VendorOrder) {
    setInvoiceFor(vo.id);
    setInvoiceForm({
      number: vo.invoice_number ?? "",
      date: vo.invoice_date ?? new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" }),
      amount: Number(vo.amount) ? Number(vo.amount).toFixed(2) : "",
    });
    setInvoiceFile(null);
  }

  // Saves the supplier's invoice on its PO: number, date, amount ex GST (GST
  // at 10%), and the file. That is what puts the cost on the job's ledger and
  // what the Xero bill is made from.
  async function saveInvoice(vo: VendorOrder) {
    const amount = Math.round((Number(invoiceForm.amount.replace(/[$,\s]/g, "")) || 0) * 100) / 100;
    if (!invoiceForm.number.trim()) { toast.error("Enter the supplier's invoice number"); return; }
    if (amount <= 0) { toast.error("Enter the invoice amount ex GST"); return; }
    setInvoiceBusy(true);
    let path = vo.invoice_storage_path ?? null;
    if (invoiceFile) {
      // "expense-receipt-" keeps the file out of technicians' reach (0047's money-file rule).
      path = `${jobId}/expense-receipt-${vo.po_number}-${Date.now()}_${invoiceFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error: uploadError } = await supabase.storage.from("job-documents").upload(path, invoiceFile);
      if (uploadError) { toast.error("Couldn't upload the invoice file"); setInvoiceBusy(false); return; }
    }
    const patch = {
      invoice_number: invoiceForm.number.trim(),
      invoice_date: invoiceForm.date || null,
      amount,
      gst_amount: Math.round(amount * 10) / 100,
      invoice_storage_path: path,
      status: vo.status === "cancelled" ? vo.status : ("received" as const),
      // Saving the form IS the office's check of an invoice read from email
      // (0124, drafted). Only sent when the column exists, so a database without it
      // saves as before.
      ...(vo.invoice_needs_check !== undefined ? { invoice_needs_check: false } : {}),
    };
    const { error, count } = await supabase.from("vendor_orders").update(patch, { count: "exact" }).eq("id", vo.id);
    setInvoiceBusy(false);
    if (error || count === 0) { toast.error("Couldn't save the invoice"); return; }
    const updated = vendorOrders.map(v => v.id === vo.id ? { ...v, ...patch } : v);
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
    setInvoiceFor(null);
    toast.success(`Invoice saved on ${vo.po_number}`);
  }

  // The office has checked an invoice read from email against its PDF (0124, drafted).
  async function confirmEmailedInvoice(vo: VendorOrder) {
    setInvoiceBusy(true);
    const { error, count } = await supabase.from("vendor_orders").update({ invoice_needs_check: false }, { count: "exact" }).eq("id", vo.id);
    setInvoiceBusy(false);
    if (error || count === 0) { toast.error("Couldn't confirm the invoice"); return; }
    const updated = vendorOrders.map(v => v.id === vo.id ? { ...v, invoice_needs_check: false } : v);
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
    toast.success(`Invoice on ${vo.po_number} checked — it can go to Xero now`);
  }

  async function sendInvoiceToXero(vo: VendorOrder) {
    setInvoiceBusy(true);
    try {
      const res = await fetch("/api/xero/push-vendor-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: vo.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(body.error ?? "Couldn't send the bill to Xero"); return; }
      const updated = vendorOrders.map(v => v.id === vo.id ? { ...v, xero_bill_id: body.xeroBillId } : v);
      setVendorOrders(updated);
      onVendorOrdersUpdate(updated);
      toast.success(`${vo.po_number} is now a bill in Xero`);
    } catch {
      toast.error("Couldn't reach the server. Check your connection.");
    } finally {
      setInvoiceBusy(false);
    }
  }

  async function openInvoiceFile(vo: VendorOrder) {
    if (!vo.invoice_storage_path) return;
    const { data } = await supabase.storage.from("job-documents").createSignedUrl(vo.invoice_storage_path, 60);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
    else toast.error("Couldn't open the invoice file");
  }

  async function openDocket(path: string) {
    const { data } = await supabase.storage.from("job-photos").createSignedUrl(path, 60);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
    else toast.error("Couldn't open the docket photo");
  }

  // A stage done, so it can be claimed (0095; Justin, 4 Nov 2026). Through the
  // same route the phone uses; the office can also reopen one.
  async function setStageComplete(cc: CostCenter, reopen: boolean) {
    try {
      const res = await fetch(`/api/jobs/${jobId}/stages/${cc.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reopen ? { reopen: true } : {}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? "Couldn't change the stage.");
        return;
      }
      setPos((prev) =>
        prev.map((p) => ({
          ...p,
          po_cost_centers: (p.po_cost_centers ?? []).map((l) => (l.id === cc.id ? { ...l, completed_at: body.completedAt ?? null } : l)),
        }))
      );
    } catch {
      toast.error("Couldn't reach the server. Check your connection.");
    }
  }

  async function deleteVendorOrder(id: string) {
    const { error, count } = await supabase.from("vendor_orders").delete({ count: "exact" }).eq("id", id);
    if (error || count === 0) { toast.error(userMessage(error, "Could not remove this vendor order.")); return; }
    const updated = vendorOrders.filter(v => v.id !== id);
    setVendorOrders(updated);
    onVendorOrdersUpdate(updated);
    toast.success("Vendor order removed");
  }

  const vendorOrdersByCostCenter: Record<string, VendorOrder[]> = {};
  for (const vo of vendorOrders) {
    (vendorOrdersByCostCenter[vo.cost_center_id] ??= []).push(vo);
  }
  const creditByOrder = creditTotals(credits);
  const committedByCostCenter: Record<string, number> = {};
  for (const vo of vendorOrders) {
    if (vo.status === "cancelled") continue;
    // Net of the order's supplier credit notes (0125).
    const net = Math.max(0, (Number(vo.amount) || 0) - (creditByOrder.get(vo.id) ?? 0));
    committedByCostCenter[vo.cost_center_id] = (committedByCostCenter[vo.cost_center_id] ?? 0) + net;
  }

  const totalAllocatedHours = pos.reduce((sum, p) => sum + (Number(p.total_hours) || 0), 0);
  const totalAllocatedValue = pos.reduce((sum, p) => sum + (Number(p.total_value) || 0), 0);
  const hoursPct = totalAllocatedHours > 0 ? Math.min((totalHoursLogged / totalAllocatedHours) * 100, 100) : 0;

  // Actual spend/hours per cost centre (stage), so budgeted vs. actual can
  // be compared stage-by-stage instead of only for the job as a whole.
  const spentByCostCenter: Record<string, number> = {};
  for (const e of expenses) {
    if (!e.cost_center_id) continue;
    spentByCostCenter[e.cost_center_id] = (spentByCostCenter[e.cost_center_id] ?? 0) + (Number(e.amount) || 0);
  }
  // Each stage's own hours, and repairs after it was finished kept apart
  // (lib/stage-hours.ts); rolled up per company cost centre for the scoreboard.
  // Variation time (0120) is priced on its variation, not the stage's hours.
  const allLines = pos.flatMap((p) => p.po_cost_centers ?? []);
  const stageHours = summariseStageHours(
    allLines.map((l) => ({ id: l.id, name: l.name, cost_centre_id: l.cost_centre_id ?? null, allocated_hours: l.allocated_hours, completed_at: l.completed_at ?? null })),
    timeEntries.map((t) => ({ cost_center_id: t.cost_center_id, hours: t.hours, clock_in: t.clock_in ?? null, entry_type: t.entry_type ?? null, variation_id: t.variation_id ?? null, extra_work_id: t.extra_work_id ?? null })),
  );
  const hoursByCostCenter: Record<string, number> = {};
  for (const [id, h] of Object.entries(stageHours.byLine)) hoursByCostCenter[id] = h.stageHours + h.repairHours;
  const centreName = (id: string | null) => (id ? costCentreOptions.find((c) => c.id === id)?.name ?? "Cost centre" : "No cost centre set");
  const showCentres = stageHours.byCentre.some((c) => c.centreId !== null);

  // One supplier order. Tech-raised ones arrive with a PO number, lines and
  // no price — the amount is typed here from the supplier invoice.
  function renderVendorOrder(vo: VendorOrder) {
    const items = [...(vo.vendor_order_items ?? [])].sort((a, b) => a.sort_order - b.sort_order);
    return (
      <div key={vo.id} className="rounded border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-xs space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="font-mono font-semibold text-slate-800">{vo.po_number}</span>
            <span className="font-medium text-slate-700"> · {vo.vendor_name}</span>
            {vo.order_number && <span className="text-slate-400 font-mono"> · {vo.order_number}</span>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-slate-400">$</span>
            <input
              key={`${vo.id}-${vo.amount}`}
              type="number" step="0.01" min="0"
              defaultValue={Number(vo.amount) ? Number(vo.amount).toFixed(2) : ""}
              placeholder="ex GST"
              title={vo.xero_bill_id ? "Already sent to Xero as a bill — change it in Xero" : "Amount ex GST, from the supplier invoice"}
              disabled={!!vo.xero_bill_id}
              onBlur={e => {
                const amount = parseFloat(e.target.value) || 0;
                if (amount !== Number(vo.amount)) updateVendorOrder(vo.id, { amount });
              }}
              className="w-20 rounded border border-slate-200 bg-white px-1 py-0.5 text-right text-slate-700"
            />
            <select
              value={vo.status}
              onChange={e => updateVendorOrderStatus(vo.id, e.target.value as VendorOrder["status"])}
              aria-label="Supplier order status"
              className={`rounded px-1.5 py-1 text-sm font-medium border-0 ${VENDOR_ORDER_STATUS_COLORS[vo.status]}`}
            >
              {(Object.keys(VENDOR_ORDER_STATUS_LABELS) as VendorOrder["status"][]).map(s => (
                <option key={s} value={s}>{VENDOR_ORDER_STATUS_LABELS[s]}</option>
              ))}
            </select>
            {/* Wrong material ordered / supplied → part of a mistake (0119). The PO tab is office/admin only. */}
            <LinkToMistakeButton jobId={jobId} source="vendor_order" sourceId={vo.id} className="text-slate-300 hover:text-amber-600" />
            <button aria-label="Remove this supplier order" onClick={() => deleteVendorOrder(vo.id)} className="text-slate-300 hover:text-red-400 transition-colors">
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
        {items.length > 0 && (
          <p className="text-slate-600">{items.map(i => `${Number(i.quantity)} × ${i.description}`).join(", ")}</p>
        )}
        {invoiceFor === vo.id ? (
          <div className="rounded border border-slate-200 bg-white p-2 space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <Input value={invoiceForm.number} onChange={e => setInvoiceForm(f => ({ ...f, number: e.target.value }))} placeholder="Supplier invoice #" className="h-7 text-xs" autoFocus />
              <Input type="date" value={invoiceForm.date} onChange={e => setInvoiceForm(f => ({ ...f, date: e.target.value }))} className="h-7 text-xs" />
              <Input inputMode="decimal" value={invoiceForm.amount} onChange={e => setInvoiceForm(f => ({ ...f, amount: e.target.value }))} placeholder="$ ex GST" className="h-7 text-xs text-right" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <FileDropzone compact file={invoiceFile} onFileChange={setInvoiceFile} accept="application/pdf,image/*" hint="PDF or image" className="min-w-0 flex-1" />
              <div className="flex shrink-0 gap-1">
                <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setInvoiceFor(null)}>Cancel</Button>
                <Button type="button" size="sm" className="h-7 text-xs" onClick={() => saveInvoice(vo)} disabled={invoiceBusy}>{invoiceBusy ? "Saving..." : "Save invoice"}</Button>
              </div>
            </div>
          </div>
        ) : vo.invoice_number ? (
          <div className="flex items-center gap-2 text-slate-600">
            <span>
              Invoice <span className="font-mono">{vo.invoice_number}</span>
              {vo.invoice_date ? ` · ${vo.invoice_date}` : ""} · ${Number(vo.amount).toFixed(2)} ex GST
            </span>
            {vo.invoice_storage_path && (
              <button onClick={() => openInvoiceFile(vo)} className="text-blue-600 hover:underline">View</button>
            )}
            {vo.xero_bill_id ? (
              <span className="text-green-700 font-medium">In Xero ✓</span>
            ) : vo.invoice_needs_check ? (
              <>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800 font-medium" title="Read from an email by the app. Check the number, date and amount against the PDF.">
                  From email — check
                </span>
                <button onClick={() => openInvoice(vo)} className="text-slate-400 hover:text-slate-600 underline">Edit</button>
                <button onClick={() => confirmEmailedInvoice(vo)} disabled={invoiceBusy} className="text-blue-600 hover:underline font-medium">Confirm</button>
              </>
            ) : (
              <>
                <button onClick={() => openInvoice(vo)} className="text-slate-400 hover:text-slate-600 underline">Edit</button>
                <button onClick={() => sendInvoiceToXero(vo)} disabled={invoiceBusy} className="text-blue-600 hover:underline font-medium">Send to Xero</button>
              </>
            )}
          </div>
        ) : vo.status !== "cancelled" ? (
          <button onClick={() => openInvoice(vo)} className="text-blue-600 hover:underline">+ Enter supplier invoice</button>
        ) : null}
        {credits.filter(c => c.vendor_order_id === vo.id).map(c => (
          <div key={c.id} className="flex items-center gap-2 text-emerald-700">
            <span>
              Credit note {c.credit_number ? <span className="font-mono">{c.credit_number}</span> : null}
              {c.credit_date ? ` · ${c.credit_date}` : ""} · −${Number(c.amount_ex_gst).toFixed(2)} ex GST
            </span>
            {c.file_path && (
              <button onClick={() => openCreditFile(c.file_path!)} className="text-blue-600 hover:underline">View</button>
            )}
            <span className="text-slate-400" title="The app doesn't send credit notes to Xero.">Enter it in Xero</span>
          </div>
        ))}
        {(dockets[vo.id] ?? []).length > 0 && (
          <div className="flex items-center gap-2">
            {(dockets[vo.id] ?? []).map((path, n) => (
              <button key={path} onClick={() => openDocket(path)} className="text-blue-600 hover:underline">
                {n === 0 ? "View docket photo" : `Docket photo ${n + 1}`}
              </button>
            ))}
          </div>
        )}
        <p className="text-slate-400">
          {[
            vo.profiles?.full_name ? `Raised by ${vo.profiles.full_name}` : null,
            vo.delivered_at ? `delivered ${new Date(vo.delivered_at).toLocaleDateString("en-AU")}` : null,
            vo.order_date,
            vo.required_by ? `needed ${vo.required_by}` : null,
            vo.emailed_at ? `emailed to ${vo.supplier_email}` : vo.supplier_email ? `email to ${vo.supplier_email} FAILED` : null,
          ].filter(Boolean).join(" · ")}
        </p>
      </div>
    );
  }

  // The PO form: a new PO at the foot of the tab, or an existing one edited
  // in place of its card. Both share the form state above.
  function renderPoForm(mode: "new" | "edit", po?: PurchaseOrder) {
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">{mode === "new" ? "New Purchase Order" : `Edit PO #${po?.po_number ?? ""}`}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Builder&apos;s PO number *</Label>
              <Input
                value={newPO.po_number}
                onChange={e => { setNewPO(p => ({ ...p, po_number: e.target.value })); setErrors({}); }}
                placeholder={`e.g. ${jobNumber}-1`}
                className={fieldErr("po_number")}
              />
              {errors.po_number
                ? <p className="text-xs text-red-500">PO number is required</p>
                : <p className="text-xs text-slate-400">For quoted work with no builder PO, keep the job number.</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Client</Label>
              <Input
                value={newPO.client_reference}
                onChange={e => setNewPO(p => ({ ...p, client_reference: e.target.value }))}
                placeholder="Optional"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Site Address</Label>
            <div className="flex gap-2">
              <Input
                value={newPO.site_address}
                onChange={e => { setNewPO(p => ({ ...p, site_address: e.target.value })); setGeocoded(null); }}
                placeholder="123 Main St, Suburb, QLD"
                className="flex-1"
                onBlur={geocodeAddress}
              />
              <Button aria-label="Find this address on the map" type="button" variant="outline" size="icon" onClick={geocodeAddress} disabled={geocoding || !newPO.site_address.trim()}>
                {geocoding ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
              </Button>
            </div>
            {geocoded && (
              <p className="text-xs text-green-600 flex items-center gap-1.5">
                <MapPin className="w-3 h-3" />Confirmed: {geocoded.display.split(",").slice(0, 3).join(",")}
              </p>
            )}
            {!geocoded && newPO.site_address && (
              <p className="text-xs text-slate-400">Click the pin icon to confirm the address for Waze and geo-fencing</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>PO value (ex GST)</Label>
            <Input
              inputMode="decimal"
              value={poValue}
              onChange={e => setPoValue(e.target.value)}
              placeholder="Blank = the cost centres' total"
              className="max-w-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Split across cost centres</Label>
            <p className="text-xs text-slate-400">
              Each cost centre&apos;s share is its budget. A drainage PO usually splits between Below Ground Drainage and
              Transport. A line can be hours only (truck cartage with no price yet). You can save now and split the
              rest later.
            </p>
            <BuilderPoLines
              value={poValue}
              lines={poLines}
              onChange={setPoLines}
              costCentres={costCentreOptions}
              stages={stages}
              loadError={costCentresFailed}
              onCostCentreAdded={(c) => setCostCentreOptions((prev) => [...prev, c])}
              valueFromLines
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closePoForm} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={() => (mode === "edit" && po ? savePOEdit(po) : savePO())} disabled={saving}>
              {saving ? "Saving..." : mode === "edit" ? "Save changes" : "Save PO"}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Scoreboard */}
      {totalAllocatedHours > 0 && (
        <Card className="border-blue-100 bg-blue-50/40">
          <CardContent className="pt-4 pb-4 space-y-3">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Hours Scoreboard</p>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm text-slate-600">Time used</span>
                <span className={`text-sm font-bold ${hoursPct >= 95 ? "text-red-600" : hoursPct >= 75 ? "text-orange-500" : "text-green-600"}`}>
                  {totalHoursLogged.toFixed(1)}h / {totalAllocatedHours.toFixed(1)}h
                </span>
              </div>
              <div className="w-full bg-slate-200 rounded-full h-3">
                <div
                  className={`h-3 rounded-full transition-all ${progressColor(hoursPct)}`}
                  style={{ width: `${hoursPct}%` }}
                />
              </div>
              <div className="flex justify-between text-xs text-slate-400 mt-1">
                <span>{hoursPct.toFixed(0)}% of budget used</span>
                <span>{Math.max(0, totalAllocatedHours - totalHoursLogged).toFixed(1)}h remaining</span>
              </div>
            </div>
            {showCentres && (
              <div className="pt-2 border-t space-y-2">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">By cost centre</p>
                {stageHours.byCentre.map((c) => {
                  const pct = c.allocatedHours > 0 ? Math.min((c.totalHours / c.allocatedHours) * 100, 100) : 0;
                  return (
                    <div key={c.centreId ?? "none"}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-slate-700">
                          {centreName(c.centreId)}
                          <span className="text-xs text-slate-400"> · {c.stageCount} stage{c.stageCount === 1 ? "" : "s"}</span>
                        </span>
                        <span className="font-medium text-slate-800">{c.totalHours.toFixed(1)}h / {c.allocatedHours.toFixed(1)}h</span>
                      </div>
                      {c.allocatedHours > 0 && (
                        <div className="w-full bg-slate-200 rounded-full h-1.5 mt-1">
                          <div className={`h-1.5 rounded-full ${progressColor(pct)}`} style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      {c.repairHours > 0 && (
                        <p className="text-xs text-amber-700 mt-0.5">includes {c.repairHours.toFixed(1)}h of repairs after stages were finished</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex justify-between text-sm pt-1 border-t">
              <span className="text-slate-500">Total PO value</span>
              <span className="font-semibold text-slate-800">${totalAllocatedValue.toFixed(2)}</span>
            </div>
            {overtimeCategory && (
              <div className="pt-2 border-t">
                <p className="text-xs font-semibold text-red-600 uppercase tracking-wide">Overtime reason logged</p>
                <p className="text-sm text-slate-700 mt-1">
                  {OVERTIME_LABELS[overtimeCategory] ?? overtimeCategory}
                  {overtimeReason ? ` — ${overtimeReason}` : ""}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* PO List */}
      {pos.map(po => editingPoId === po.id ? (
        <div key={po.id}>{renderPoForm("edit", po)}</div>
      ) : (
        <Card key={po.id}>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">PO #{po.po_number}</CardTitle>
                <label className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                  Value $
                  <input
                    key={`${po.id}-value-${po.total_value}`}
                    inputMode="decimal"
                    defaultValue={Number(po.total_value || 0).toFixed(2)}
                    onBlur={e => setPOValue(po, e.target.value)}
                    title="The PO's value ex GST, as the builder wrote it (or the quote total)"
                    className="w-28 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-right text-slate-800"
                  />
                  ex GST
                </label>
                {po.client_reference && <p className="text-xs text-slate-500 mt-0.5">Ref: {po.client_reference}</p>}
                {po.site_address && (
                  <p className="text-xs text-slate-400 flex items-center gap-1 mt-1">
                    <MapPin className="w-3 h-3 shrink-0" />{po.site_address}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {po.site_lat && po.site_lng && (
                  <a href={`https://waze.com/ul?ll=${po.site_lat},${po.site_lng}&navigate=yes`} target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" size="sm" className="gap-1.5 text-blue-600 border-blue-200 hover:bg-blue-50 h-8 text-xs">
                      <Navigation className="w-3.5 h-3.5" />Waze
                    </Button>
                  </a>
                )}
                <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => openEditPO(po)}>
                  <Pencil className="w-3.5 h-3.5" />Edit
                </Button>
                {Number(po.total_value) > 0 && (() => {
                  const inv = poInvoiceState(po, poInvoices);
                  const money = (n: number) => n.toLocaleString("en-AU", { style: "currency", currency: "AUD" });
                  const links = inv.invoices.map((i) => (
                    <a key={i.id} href={`/dashboard/invoices/${i.id}`} className="underline hover:text-emerald-900">
                      {i.invoice_number ? `#${i.invoice_number}` : "invoice"}
                    </a>
                  ));
                  if (inv.status === "full") {
                    return (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 h-8 text-xs font-medium text-emerald-800" title="This PO's value is already on invoices">
                        <FileText className="w-3.5 h-3.5" />Invoiced {links.map((l, k) => <span key={k}>{k > 0 ? ", " : ""}{l}</span>)}
                      </span>
                    );
                  }
                  return (
                    <>
                      {inv.status === "part" && (
                        <span className="text-xs text-amber-700" title="Progress claims so far">
                          Invoiced {money(inv.invoiced)} of {money(Number(po.total_value))}{inv.credited > 0 ? ` after ${money(inv.credited)} credited` : ""} ({links.map((l, k) => <span key={k}>{k > 0 ? ", " : ""}{l}</span>)})
                        </span>
                      )}
                      <a href={`/dashboard/invoices/new?job_id=${jobId}&po_id=${po.id}`}>
                        <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs">
                          <FileText className="w-3.5 h-3.5" />{inv.status === "part" ? "Invoice next claim" : "Invoice this PO"}
                        </Button>
                      </a>
                    </>
                  );
                })()}
                <button onClick={() => deletePO(po.id)} className="text-slate-300 hover:text-red-400 transition-colors p-1" aria-label="Delete PO">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </CardHeader>
          {(() => {
            const lines = po.po_cost_centers ?? [];
            const unsplit = Math.round((Number(po.total_value || 0) - lines.reduce((s, l) => s + (Number(l.allocated_amount) || 0), 0)) * 100) / 100;
            return (
            <CardContent className="pt-0 space-y-3">
              {lines.map(cc => {
                const spent = spentByCostCenter[cc.id] ?? 0;
                const hoursLogged = stageHours.byLine[cc.id]?.stageHours ?? 0;
                const repairHours = stageHours.byLine[cc.id]?.repairHours ?? 0;
                const allocatedAmount = Number(cc.allocated_amount) || 0;
                const allocatedHours = Number(cc.allocated_hours) || 0;
                const dollarPct = allocatedAmount > 0 ? Math.min((spent / allocatedAmount) * 100, 100) : 0;
                const stageHoursPct = allocatedHours > 0 ? Math.min((hoursLogged / allocatedHours) * 100, 100) : 0;
                const committed = committedByCostCenter[cc.id] ?? 0;
                const committedPct = allocatedAmount > 0 ? Math.min((committed / allocatedAmount) * 100, 100) : 0;
                const ccVendorOrders = vendorOrdersByCostCenter[cc.id] ?? [];
                return (
                  <div key={cc.id} className="rounded-lg border border-slate-100 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-800">
                        {cc.name}
                        {cc.code && <span className="ml-2 text-xs text-slate-400 font-mono font-normal">{cc.code}</span>}
                        {cc.completed_at ? (
                          <span className="ml-2 text-xs font-medium text-green-700 bg-green-50 px-1.5 py-0.5 rounded">
                            ✓ Stage complete {new Date(cc.completed_at).toLocaleDateString("en-AU")}
                            <button onClick={() => setStageComplete(cc, true)} className="ml-1.5 text-slate-400 hover:text-slate-600 underline font-normal">reopen</button>
                          </span>
                        ) : (
                          <button onClick={() => setStageComplete(cc, false)} className="ml-2 text-xs font-normal text-blue-600 hover:underline">Mark stage complete</button>
                        )}
                      </p>
                      <select
                        value={cc.cost_centre_id ?? ""}
                        onChange={e => setLineCostCentre(cc.id, po.id, e.target.value)}
                        title="Company cost centre"
                        className={`h-7 rounded border bg-white px-1.5 text-xs ${cc.cost_centre_id ? "border-slate-200 text-slate-600" : "border-orange-300 text-orange-700"}`}
                      >
                        <option value="">Set cost centre…</option>
                        {costCentreOptions.map(c => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs text-slate-500 mb-1">
                        <span>${spent.toFixed(2)} spent</span>
                        <span>${allocatedAmount.toFixed(2)} allocated</span>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-2">
                        <div className={`h-2 rounded-full ${progressColor(dollarPct)}`} style={{ width: `${dollarPct}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs text-slate-500 mb-1">
                        <span>{hoursLogged.toFixed(1)}h logged</span>
                        <span>{allocatedHours.toFixed(1)}h allocated</span>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-2">
                        <div className={`h-2 rounded-full ${progressColor(stageHoursPct)}`} style={{ width: `${stageHoursPct}%` }} />
                      </div>
                      {repairHours > 0 && (
                        <p className="text-xs text-amber-700 mt-1">
                          + {repairHours.toFixed(1)}h of repairs after this stage was finished — not counted against its hours
                        </p>
                      )}
                    </div>
                    {allocatedAmount > 0 && (
                      <div>
                        <div className="flex justify-between text-xs text-slate-500 mb-1">
                          <span>${committed.toFixed(2)} committed</span>
                          <span>${allocatedAmount.toFixed(2)} allocated</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-2">
                          <div className="h-2 rounded-full bg-sky-400" style={{ width: `${committedPct}%` }} />
                        </div>
                      </div>
                    )}

                    {/* Vendor Orders */}
                    <div className="pt-1 space-y-1.5">
                      {ccVendorOrders.map(vo => renderVendorOrder(vo))}

                      {voFormOpenFor === cc.id ? (
                        <div className="rounded border border-slate-200 p-2 space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <SupplierPicker
                              className="col-span-2"
                              suppliers={suppliers}
                              recentIds={recentSuppliers}
                              value={voForm.supplier_id}
                              onChange={(id, typed) =>
                                setVoForm(p => ({ ...p, supplier_id: id, other_name: id === OTHER_SUPPLIER ? typed || p.other_name : p.other_name }))
                              }
                            />
                            {voForm.supplier_id === OTHER_SUPPLIER && (
                              <Input
                                autoFocus
                                value={voForm.other_name}
                                onChange={e => setVoForm(p => ({ ...p, other_name: e.target.value }))}
                                placeholder="Supplier name *"
                                className="col-span-2 text-base sm:text-xs h-7"
                              />
                            )}
                            <Input
                              type="date"
                              aria-label="Order date"
                              value={voForm.order_date}
                              onChange={e => setVoForm(p => ({ ...p, order_date: e.target.value }))}
                              className="text-xs h-7"
                            />
                            <Input
                              value={voForm.notes}
                              onChange={e => setVoForm(p => ({ ...p, notes: e.target.value }))}
                              placeholder="Notes (optional)"
                              className="text-xs h-7"
                            />
                          </div>
                          <p className="text-[11px] text-slate-400">
                            A PO number is given when you save. The price comes later, from the supplier&apos;s invoice.
                          </p>
                          <div className="flex justify-end gap-2">
                            <Button aria-label="Close the supplier order form" type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { setVoFormOpenFor(null); setVoForm(BLANK_VO_FORM); }}>
                              <X className="w-3 h-3" />
                            </Button>
                            <Button type="button" size="sm" className="h-7 text-xs" onClick={() => saveVendorOrder(cc.id)} disabled={voSaving}>
                              {voSaving ? "Raising..." : "Raise PO"}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => setVoFormOpenFor(cc.id)}
                          className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600 transition-colors"
                        >
                          <ShoppingCart className="w-3 h-3" />Raise supplier PO
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {unsplit !== 0 && (
                <p className={`text-xs font-medium ${unsplit > 0 ? "text-orange-600" : "text-red-600"}`}>
                  {unsplit > 0
                    ? `$${unsplit.toFixed(2)} of this PO isn't split across cost centres yet.`
                    : `The cost centres add up to $${(-unsplit).toFixed(2)} more than the PO value.`}
                </p>
              )}
              {addLinesFor === po.id ? (
                <div className="rounded-lg border border-dashed border-slate-200 p-3 space-y-2">
                  <BuilderPoLines
                    value={unsplit > 0 ? unsplit.toFixed(2) : ""}
                    lines={addLines}
                    onChange={setAddLines}
                    costCentres={costCentreOptions}
                    stages={stages}
                    loadError={costCentresFailed}
                    onCostCentreAdded={(c) => setCostCentreOptions((prev) => [...prev, c])}
                  />
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => { setAddLinesFor(null); setAddLines([blankLine()]); }}>Cancel</Button>
                    <Button type="button" size="sm" className="h-7 text-xs" onClick={() => saveAddedLines(po)}>Add</Button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => { setAddLinesFor(po.id); setAddLines([{ ...blankLine(), amount: unsplit > 0 ? unsplit.toFixed(2) : "" }]); }}
                  className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 transition-colors"
                >
                  <Plus className="w-3 h-3" />Add cost centre to this PO
                </button>
              )}
              <div className="flex justify-between text-sm pt-2 border-t font-semibold text-slate-800">
                <span>PO Total</span>
                <span>${Number(po.total_value).toFixed(2)} · {Number(po.total_hours).toFixed(1)}h</span>
              </div>
            </CardContent>
            );
          })()}
        </Card>
      ))}

      {/* Add PO Form */}
      {showForm ? (
        renderPoForm("new")
      ) : (
        <Button variant="outline" className="gap-2" onClick={openNewPO}>
          <Plus className="w-4 h-4" />Add Purchase Order
        </Button>
      )}
    </div>
  );
}
