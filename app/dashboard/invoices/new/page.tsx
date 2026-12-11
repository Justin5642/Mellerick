"use client";

import { isMissingVariationPoColumn, variationsCustomerPo } from "@/lib/variation-po";
import { useState, useEffect, useMemo, useRef, Suspense } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CUSTOMER_PO_MAX, normalizeCustomerPo } from "@/lib/customer-po";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Plus, Trash2, GitPullRequestArrow } from "lucide-react";
import Link from "next/link";
import { CustomerPicker } from "@/components/customer-picker";
import { PaymentTermsField } from "@/components/invoice/payment-terms-field";
import { attachCredits } from "@/lib/credit-notes-read";
import { claimBuilderPo, poForCustomerPo, poInvoiceLines, poInvoiceState, pricedPos, type PoInvoiceRef } from "@/lib/po-invoice";
import { melbourneDay } from "@/lib/invoice-terms";
import { moneyTotals } from "@/lib/replace-line-items";
import { variationLineDescription } from "@/lib/variation-qty";
import { CONTACT_NAME_MAX, invoiceContactColumns, isMissingInvoiceContactColumn, withoutContactColumns } from "@/lib/invoice-contact";
import { ProgressClaimFields, emptyClaimDraft, claimColumns, claimDraftFromInvoice, type ClaimDraft } from "@/components/invoice/progress-claim-fields";
import { userMessage } from "@/lib/user-message";
import { isNegativeInvoice } from "@/lib/negative-invoice";
import { NegativeInvoiceNotice } from "@/components/invoice/negative-invoice-notice";

interface LineItem { name: string; description: string; quantity: string; unit_price: string; variationId?: string; }
interface JobOption {
  id: string;
  job_number: number;
  title: string;
  status: string;
  customer_id: string;
  customers?: { name: string } | null;
  sites?: { address_line1: string; suburb: string } | null;
}
function jobLabel(j: JobOption) {
  return `#${j.job_number} — ${j.title}`;
}
interface UnbilledVariation {
  id: string;
  custom_name: string | null;
  variation_type_id: string | null;
  quantity: number;
  unit: string;
  rate: number | null;
  total_amount: number | null;
  variation_types?: { name: string } | null;
}

export default function NewInvoicePage() {
  // useSearchParams() needs a Suspense boundary above it in the App Router.
  return (
    <Suspense fallback={null}>
      <NewInvoiceForm />
    </Suspense>
  );
}

function NewInvoiceForm() {
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [pricingItems, setPricingItems] = useState<any[]>([]);
  const [allJobs, setAllJobs] = useState<JobOption[]>([]);
  const [jobQuery, setJobQuery] = useState("");
  const [showJobResults, setShowJobResults] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  // Once the office edits the description of works, stop auto-overwriting it
  // from the linked job (mirrors titleTouched).
  const [workDescTouched, setWorkDescTouched] = useState(false);

  // Reactive, unlike reading window.location.search once: the App Router
  // can navigate from /dashboard/invoices/new?job_id=A to ?job_id=B without
  // remounting this component (same route, only the query string changed),
  // so a mount-only read would keep showing whatever the *first* visit's
  // params were — e.g. blank, if "+ New Invoice" was opened earlier in the
  // session. useSearchParams() plus the effect below keep it in sync on
  // every navigation, not just the first.
  const searchParams = useSearchParams();
  const jobIdParam = searchParams.get("job_id");
  const customerIdParam = searchParams.get("customer_id");
  const titleParam = searchParams.get("title");
  // "Invoice this PO" on the job's PO tab: start from that one builder PO.
  const poIdParam = searchParams.get("po_id");

  const [form, setForm] = useState({
    title: titleParam ?? "",
    customer_id: customerIdParam ?? "",
    job_id: jobIdParam ?? "",
    due_date: "",
    notes: "",
    work_description: "",
    customer_po: "",
  });
  // Contact / supervisor and, for a manual invoice, its site (0127). Shown
  // only once a read has found the columns (hidden before 0127 is applied).
  const [contactName, setContactName] = useState("");
  const [siteId, setSiteId] = useState("");
  const [contactColumns, setContactColumns] = useState(false);
  const [customerSites, setCustomerSites] = useState<{ id: string; name: string | null; address_line1: string | null; suburb: string | null }[]>([]);
  // Edited by hand: a later job pick must not overwrite it.
  const [poTouched, setPoTouched] = useState(!!poIdParam);
  // Payment terms count from today, the day the invoice is raised.
  const invoiceDay = useMemo(() => melbourneDay(new Date()), []);
  const [claim, setClaim] = useState<ClaimDraft>(emptyClaimDraft);
  const [lineItems, setLineItems] = useState<LineItem[]>([{ name: "", description: "", quantity: "1", unit_price: "" }]);
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const [unbilledVariations, setUnbilledVariations] = useState<UnbilledVariation[]>([]);
  const [prefilling, setPrefilling] = useState(false);
  // The job we've already pulled line items from, so switching jobs re-pulls
  // but unrelated re-renders don't clobber what the office has since edited.
  const prefilledJobRef = useRef<string>("");
  const addedVariationIds = lineItems.filter((i) => i.variationId).map((i) => i.variationId as string);

  const jobSelectFields = "id, job_number, title, status, customer_id, customers(name), sites(address_line1, suburb)";

  useEffect(() => {
    async function load() {
      const [{ data: p }, { data: j }] = await Promise.all([
        supabase.from("pricing_items").select("*").eq("is_active", true).order("name"),
        // Loaded once for the job search box below — deliberately not filtered
        // by status or customer, since a job needing a top-up invoice for a
        // late-approved variation might not be "completed", and letting people
        // search by address/customer means they shouldn't have to pick the
        // customer first just to narrow the job list.
        supabase.from("jobs").select(jobSelectFields).neq("status", "cancelled").order("updated_at", { ascending: false }).limit(500),
      ]);
      setPricingItems(p ?? []);
      setAllJobs((j as any) ?? []);
      const probe = await supabase.from("invoices").select("contact_name, site_id").limit(1);
      setContactColumns(!probe.error);
    }
    load();
  }, []);

  // The customer's active sites, for an invoice with no job.
  useEffect(() => {
    if (!form.customer_id || form.job_id || !contactColumns) { setCustomerSites([]); return; }
    supabase
      .from("sites")
      .select("id, name, address_line1, suburb")
      .eq("customer_id", form.customer_id)
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => setCustomerSites((data as any) ?? []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customer_id, form.job_id, contactColumns]);
  useEffect(() => {
    if (siteId && !customerSites.some((s) => s.id === siteId)) setSiteId("");
  }, [customerSites, siteId]);

  useEffect(() => {
    // Keeps form fields synced to the URL's job_id/customer_id/title any time
    // they change — including when this exact component instance was already
    // mounted (e.g. "+ New Invoice" was opened earlier this session) and the
    // App Router just swapped the query string rather than remounting the
    // page. Without this, the form would silently keep showing whatever the
    // *first* visit's params were.
    if (jobIdParam || customerIdParam || titleParam) {
      setTitleTouched(false);
      setForm((prev) => ({
        ...prev,
        job_id: jobIdParam ?? prev.job_id,
        customer_id: customerIdParam ?? prev.customer_id,
        title: titleParam ?? prev.title,
      }));
    }
  }, [jobIdParam, customerIdParam, titleParam]);

  useEffect(() => {
    // Arrived here from the "Ready to Invoice" queue with a job_id in the
    // URL. Fetch that exact job directly (no status/customer filter) so the
    // search box shows it pre-selected even if it isn't in the bulk list
    // below yet, or isn't "completed" — nothing here should require retyping
    // what the queue already knew. Re-runs whenever job_id changes, not just
    // on mount, for the same reason as the effect above.
    async function loadLinkedJob() {
      if (!jobIdParam) { setJobQuery(""); return; }
      const { data } = await supabase.from("jobs").select(jobSelectFields).eq("id", jobIdParam).single();
      if (data) {
        if (!customerIdParam) setForm((prev) => (prev.customer_id ? prev : { ...prev, customer_id: (data as any).customer_id }));
        setJobQuery(jobLabel(data as any));
        setAllJobs((prev) => (prev.some((j) => j.id === (data as any).id) ? prev : [data as any, ...prev]));
      }
    }
    loadLinkedJob();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobIdParam]);

  const jobMatches = useMemo(() => {
    const q = jobQuery.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/);
    return allJobs
      .filter((j) => {
        const haystack = `${j.job_number} ${j.title} ${j.customers?.name ?? ""} ${j.sites?.address_line1 ?? ""} ${j.sites?.suburb ?? ""}`.toLowerCase();
        return tokens.every((t) => haystack.includes(t));
      })
      .slice(0, 8);
  }, [jobQuery, allJobs]);

  function selectJob(j: JobOption) {
    setForm((prev) => ({
      ...prev,
      job_id: j.id,
      customer_id: j.customer_id,
      title: titleTouched ? prev.title : j.title || prev.title,
    }));
    setJobQuery(jobLabel(j));
    setShowJobResults(false);
    setErrors((prev) => ({ ...prev, customer_id: false }));
  }

  function clearJob() {
    setForm((prev) => ({ ...prev, job_id: "" }));
    setJobQuery("");
  }

  useEffect(() => {
    async function loadUnbilledVariations() {
      if (!form.job_id) { setUnbilledVariations([]); return; }
      const read = (columns: string) =>
        supabase
          .from("job_variations")
          .select(columns)
          .eq("job_id", form.job_id)
          .in("status", ["approved", "auto_approved"])
          .is("invoice_id", null);
      const base = "id, variation_type_id, custom_name, quantity, unit, rate, total_amount, variation_types(name)";
      // The builder's PO for the variation (0140, a draft); retried without it before 0140.
      let { data, error } = await read(`${base}, builder_po_number`);
      if (isMissingVariationPoColumn(error)) ({ data, error } = await read(base));
      setUnbilledVariations((data as any) ?? []);
    }
    loadUnbilledVariations();
  }, [form.job_id]);

  // ?with_variations=1 (the "Create invoice" button on Approvals → Variations
  // to invoice): put every unbilled variation on the invoice straight away,
  // once, instead of leaving them as suggestions to click.
  const autoAddVariations = searchParams.get("with_variations") === "1";
  const autoAdded = useRef(false);
  const variationPoRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoAddVariations || autoAdded.current || unbilledVariations.length === 0) return;
    autoAdded.current = true;
    unbilledVariations.forEach((v) => addVariationToInvoice(v));
    // Their builder PO (0140) becomes the Customer PO, unless typed already.
    const po = variationsCustomerPo(unbilledVariations as { builder_po_number?: string | null }[]);
    if (po && !poTouched) {
      variationPoRef.current = po;
      setForm((prev) => ({ ...prev, customer_po: po }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAddVariations, unbilledVariations]);

  useEffect(() => {
    // The job's PO number (0083) comes with it, until the office types their
    // own — a variation can arrive on a separate PO.
    async function prefillCustomerPo() {
      if (poTouched) return;
      if (!form.job_id) {
        setForm((prev) => (prev.customer_po ? { ...prev, customer_po: "" } : prev));
        return;
      }
      const { data } = await supabase.from("jobs").select("customer_po").eq("id", form.job_id).single();
      // A variation's own builder PO (0140), once set, wins over the job's.
      setForm((prev) => ({ ...prev, customer_po: variationPoRef.current ?? data?.customer_po ?? "" }));
    }
    prefillCustomerPo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.job_id]);

  // The job's supervisor / site contact (0130) becomes the invoice's Contact /
  // supervisor, until the office types their own. Silent before 0130.
  const contactTouched = useRef(false);
  useEffect(() => {
    if (contactTouched.current || !form.job_id) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from("jobs").select("site_contact_name").eq("id", form.job_id).maybeSingle();
      if (cancelled || error || contactTouched.current) return;
      const name = (data as { site_contact_name?: string | null } | null)?.site_contact_name?.trim();
      if (name) setContactName(name);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.job_id]);

  // The job's builder POs (Stage 2: one per stage). Picking one puts its number
  // on the invoice and, for a progress claim, claims against that PO's value.
  const [jobPos, setJobPos] = useState<{ id: string; po_number: string; total_value: number }[]>([]);
  // The job's invoices, to mark POs already invoiced (Emma, 25 Nov 2026).
  const [jobInvoices, setJobInvoices] = useState<PoInvoiceRef[]>([]);
  useEffect(() => {
    if (!form.job_id) { setJobPos([]); return; }
    supabase
      .from("purchase_orders")
      .select("id, po_number, total_value")
      .eq("job_id", form.job_id)
      .order("created_at")
      .then(({ data }) => setJobPos(pricedPos((data ?? []) as { id: string; po_number: string; total_value: number }[])));
    supabase
      .from("invoices")
      .select("id, invoice_number, subtotal, status, customer_po")
      .eq("job_id", form.job_id)
      .then(async ({ data, error }) => setJobInvoices(error ? [] : await attachCredits(supabase, (data ?? []) as PoInvoiceRef[])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.job_id]);
  const pickedPo = poForCustomerPo(jobPos, form.customer_po);
  const pickedPoInvoiced = pickedPo ? poInvoiceState(pickedPo, jobInvoices) : null;

  // "Invoice this PO": the PO's number, a title naming it, and its value as
  // the lines (lib/po-invoice.ts). Says so when this PO already has an invoice.
  const [poAlreadyInvoiced, setPoAlreadyInvoiced] = useState<string | null>(null);
  const prefilledPoRef = useRef("");
  useEffect(() => {
    async function prefillFromPo() {
      if (!poIdParam || !jobIdParam || prefilledPoRef.current === poIdParam) return;
      prefilledPoRef.current = poIdParam;
      const { data: po } = await supabase
        .from("purchase_orders")
        .select("po_number, total_value, po_cost_centers(name, allocated_amount, sort_order)")
        .eq("id", poIdParam)
        .eq("job_id", jobIdParam)
        .maybeSingle();
      if (!po) { toast.error("Couldn't load that PO. Pick it from the PO list below."); return; }
      const poNumber = (po as any).po_number as string;
      setForm((prev) => ({
        ...prev,
        customer_po: poNumber,
        title: prev.title ? `${prev.title} — PO ${poNumber}` : `PO ${poNumber}`,
      }));
      setLineItems(poInvoiceLines({
        po_number: poNumber,
        total_value: Number((po as any).total_value) || 0,
        lines: ((po as any).po_cost_centers ?? []) as { name: string; allocated_amount: number | null; sort_order: number | null }[],
      }));
      const { data: existing } = await supabase
        .from("invoices")
        .select("invoice_number")
        .eq("job_id", jobIdParam)
        .eq("customer_po", poNumber)
        .limit(1);
      setPoAlreadyInvoiced(existing && existing.length > 0 ? String((existing[0] as any).invoice_number ?? "") || "yes" : null);
    }
    prefillFromPo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poIdParam, jobIdParam]);

  useEffect(() => {
    // Pre-fill "Description of Works" from the linked job's on-site record so
    // the office starts from what the technician actually wrote rather than a
    // blank box: prefer the typed completion notes, fall back to the
    // voice-report transcript. Stops once the office has edited the field
    // (workDescTouched) so a re-selected job can't clobber their wording.
    async function prefillWorkDescription() {
      if (workDescTouched) return;
      if (!form.job_id) {
        setForm((prev) => (prev.work_description ? { ...prev, work_description: "" } : prev));
        return;
      }
      const { data } = await supabase
        .from("jobs")
        .select("completion_notes, voice_report_transcript")
        .eq("id", form.job_id)
        .single();
      const desc = (data?.completion_notes || data?.voice_report_transcript || "").trim();
      setForm((prev) => ({ ...prev, work_description: desc }));
    }
    prefillWorkDescription();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.job_id]);

  useEffect(() => {
    // Pull the job's built-up line items (auto labour, the one-off call-out
    // fee, and any parts added on the job) straight onto the invoice, so
    // "create invoice from job" starts complete instead of blank. We first
    // reconcile the job's billing (see /api/jobs/[id]/sync-billing) so a
    // dropped per-entry sync can't leave labour/call-out missing at bill time.
    // Runs once per distinct job selection (prefilledJobRef) so it doesn't
    // wipe edits on unrelated re-renders.
    async function prefillFromJob() {
      if (!form.job_id) { prefilledJobRef.current = ""; return; }
      if (prefilledJobRef.current === form.job_id) return;
      prefilledJobRef.current = form.job_id;
      // Invoicing one PO: its own lines come from the PO, not the whole job.
      if (poIdParam && form.job_id === jobIdParam) return;
      setPrefilling(true);
      try {
        await fetch(`/api/jobs/${form.job_id}/sync-billing`, { method: "POST" }).catch(() => {});
        const { data } = await supabase
          .from("job_items")
          .select("name, description, quantity, unit_price")
          .eq("job_id", form.job_id)
          .order("created_at");
        if (data && data.length > 0) {
          setLineItems(
            data.map((i: any) => ({
              name: i.name,
              description: i.description ?? "",
              quantity: String(i.quantity),
              unit_price: String(i.unit_price),
            }))
          );
        }
      } finally {
        setPrefilling(false);
      }
    }
    prefillFromJob();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.job_id]);

  function addVariationToInvoice(v: UnbilledVariation) {
    setLineItems((prev) => {
      const withoutBlankFirst = prev.length === 1 && !prev[0].name && !prev[0].unit_price ? [] : prev;
      return [
        ...withoutBlankFirst,
        {
          name: v.variation_types?.name ?? v.custom_name ?? "Variation",
          description: variationLineDescription(v),
          quantity: "1",
          unit_price: String(v.total_amount ?? (Number(v.rate ?? 0) * Number(v.quantity))),
          variationId: v.id,
        },
      ];
    });
  }


  function setField(field: string, value: string | null) {
    setForm(prev => ({ ...prev, [field]: value ?? "" }));
    if (errors[field]) setErrors(prev => ({ ...prev, [field]: false }));
  }

  function setCustomer(value: string) {
    setField("customer_id", value);
    // Manually changing the customer away from the linked job's customer
    // would leave a mismatched pairing — clear the job selection instead of
    // silently keeping a stale link.
    const linkedJob = allJobs.find(j => j.id === form.job_id);
    if (linkedJob && linkedJob.customer_id !== value) {
      clearJob();
    }
  }

  function err(field: string) {
    return errors[field] ? "border-red-500 focus-visible:ring-red-500" : "";
  }

  function setItem(index: number, field: keyof LineItem, value: string) {
    setLineItems(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
    if (field === "name" && errors.lineItems) setErrors(prev => ({ ...prev, lineItems: false }));
  }

  function addFromCatalogue(pricingItem: any) {
    setLineItems(prev => [...prev, { name: pricingItem.name, description: pricingItem.description ?? "", quantity: "1", unit_price: String(pricingItem.unit_price) }]);
  }

  function removeItem(index: number) {
    setLineItems(prev => prev.filter((_, i) => i !== index));
  }

  // Rounded to cents once, in one place — see lib/replace-line-items.ts. Raw
  // float arithmetic stored straight into decimal(10,2) produced a tax invoice
  // whose subtotal plus GST did not equal its total, because invoice_items.total
  // is a generated column computed in exact numeric while the header carried the
  // JS artifact, and the three rounded independently on the PDF.
  const { subtotal, tax: gst, total } = moneyTotals(
    lineItems.map(i => ({ quantity: parseFloat(i.quantity) || 0, unit_price: parseFloat(i.unit_price) || 0 }))
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const newErrors: Record<string, boolean> = {};
    if (!form.title.trim()) newErrors.title = true;
    if (!form.customer_id) newErrors.customer_id = true;
    if (lineItems.every(i => !i.name)) newErrors.lineItems = true;
    if (Object.keys(newErrors).length > 0) { setErrors(newErrors); return; }
    // A minus total is a credit note on the invoice it reduces, never a tax invoice (lib/negative-invoice.ts).
    if (isNegativeInvoice(subtotal)) { toast.error("This adds up to less than $0 — issue a credit note instead (see the red box)."); return; }
    const claimCols = claimColumns(claim);
    if (!claimCols.ok) { toast.error(claimCols.error); return; }
    setLoading(true);
    const row = {
      ...claimCols.columns,
      ...form,
      job_id: form.job_id || null,
      due_date: form.due_date || null,
      customer_po: normalizeCustomerPo(form.customer_po),
      subtotal, tax_amount: gst, total,
      status: "draft",
      ...invoiceContactColumns({ columnsPresent: contactColumns, contactName, siteId, jobId: form.job_id }),
    };
    let { data: invoice, error } = await supabase.from("invoices").insert(row).select().single();
    if (error && isMissingInvoiceContactColumn(error)) {
      // A database without 0127: save without the contact / site.
      ({ data: invoice, error } = await supabase.from("invoices").insert(withoutContactColumns(row)).select().single());
      if (!error && contactName.trim()) toast.warning("Saved without the contact / supervisor — that isn't switched on yet.");
    }

    if (error || !invoice) { toast.error(userMessage(error, "Failed to create invoice")); setLoading(false); return; }

    // The parent insert was checked; these three were not, and the ORDER of
    // that mattered more than the missing checks. `ready_to_invoice = false`
    // removes the job from the office's queue, so if it succeeded while an
    // earlier write had failed, nothing ever prompted anyone to look again —
    // the invoice sat empty or the variations sat unbilled, invisibly.
    //
    // Each is now checked, and the queue flag is cleared LAST, so a failure
    // above it leaves the job exactly where the office will see it.
    const validItems = lineItems.filter(i => i.name && i.unit_price);
    if (validItems.length > 0) {
      const { error: itemsError } = await supabase.from("invoice_items").insert(validItems.map(i => ({
        invoice_id: invoice.id,
        name: i.name,
        description: i.description || null,
        quantity: parseFloat(i.quantity) || 1,
        unit_price: parseFloat(i.unit_price),
      })));

      if (itemsError) {
        // The invoice exists but has no lines. Both send routes and the Xero
        // push refuse a line-item-less invoice, so it cannot reach a customer —
        // but it must not be reported as created either.
        toast.error(
          `Invoice ${invoice.invoice_number ?? ""} was created but its line items were not saved ` +
            `(${itemsError.message}). Open it and add them before sending.`
        );
        setLoading(false);
        router.push(`/dashboard/invoices/${invoice.id}`);
        return;
      }
    }

    // Mark any variations that were pulled onto this invoice as billed, so
    // they drop off the "unbilled" warning and can't be double-invoiced.
    const includedVariationIds = validItems.filter(i => i.variationId).map(i => i.variationId as string);
    if (includedVariationIds.length > 0) {
      const { error: variationsError } = await supabase
        .from("job_variations")
        .update({ invoice_id: invoice.id })
        .in("id", includedVariationIds);

      if (variationsError) {
        // This is the double-invoice path: the work is billed on this invoice,
        // but the variations still look unbilled, so the next invoice offers
        // them again.
        toast.error(
          `Invoice created, but ${includedVariationIds.length} variation(s) were not marked as billed ` +
            `(${variationsError.message}). They will still show as unbilled — do NOT add them to another invoice.`
        );
        setLoading(false);
        router.push(`/dashboard/invoices/${invoice.id}`);
        return;
      }
    }

    if (form.job_id) {
      const { error: jobError } = await supabase.from("jobs").update({ ready_to_invoice: false }).eq("id", form.job_id);
      if (jobError) {
        // Harmless direction: the job stays in Ready to Invoice. Say so rather
        // than leaving someone to wonder why it is still listed.
        toast.warning(`Invoice created, but this job is still flagged Ready to Invoice (${userMessage(jobError, "the server didn't say why")}).`);
        setLoading(false);
        router.push(`/dashboard/invoices/${invoice.id}`);
        return;
      }
    }

    toast.success("Invoice created");
    router.refresh();
    router.push(`/dashboard/invoices/${invoice.id}`);
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/invoices">
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500"><ArrowLeft className="w-4 h-4" />Back</Button>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">New Invoice</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Invoice Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Linked Job <span className="font-normal text-slate-400">(optional)</span></Label>
              <div className="relative">
                <Input
                  value={jobQuery}
                  onChange={e => {
                    setJobQuery(e.target.value);
                    setShowJobResults(true);
                    if (form.job_id) setForm(prev => ({ ...prev, job_id: "" }));
                  }}
                  onFocus={() => setShowJobResults(true)}
                  onBlur={() => setTimeout(() => setShowJobResults(false), 150)}
                  placeholder="Search by job number, title, customer or address..."
                  className={form.job_id ? "pr-14" : ""}
                />
                {form.job_id && (
                  <button
                    type="button"
                    onClick={clearJob}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-red-500"
                  >
                    Clear
                  </button>
                )}
                {showJobResults && jobQuery.trim().length > 0 && (
                  <div className="absolute z-10 mt-1 w-full bg-white border rounded-md shadow-lg max-h-64 overflow-y-auto">
                    {jobMatches.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-slate-400">No jobs match &ldquo;{jobQuery}&rdquo;</p>
                    ) : (
                      jobMatches.map(j => (
                        <button
                          key={j.id}
                          type="button"
                          onClick={() => selectJob(j)}
                          className="w-full text-left px-3 py-2 hover:bg-slate-50 border-b last:border-0"
                        >
                          <p className="text-sm font-medium text-slate-800 truncate">{jobLabel(j)}</p>
                          <p className="text-xs text-slate-500 truncate">
                            {j.customers?.name}
                            {j.sites ? ` · ${j.sites.address_line1}, ${j.sites.suburb}` : ""}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <p className="text-xs text-slate-400">Picking a job fills in the customer and title below automatically. Leave it blank for a manual invoice — pick the customer and type the lines.</p>
            </div>
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input
                value={form.title}
                onChange={e => { setTitleTouched(true); setField("title", e.target.value); }}
                placeholder="e.g. Bathroom renovation — 123 Main St"
                className={err("title")}
              />
              {errors.title && <p className="text-xs text-red-500">Title is required</p>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Customer *</Label>
                <CustomerPicker
                  value={form.customer_id}
                  onChange={v => setCustomer(v)}
                  placeholder="Search customers..."
                  error={errors.customer_id}
                  allowCreate
                />
                {errors.customer_id && <p className="text-xs text-red-500">Customer is required</p>}
              </div>
              <PaymentTermsField
                dueDate={form.due_date}
                invoiceDay={invoiceDay}
                onChange={(d) => setField("due_date", d)}
              />
              {contactColumns && (
                <div className="space-y-2">
                  <Label htmlFor="contact_name">Contact / supervisor</Label>
                  <Input
                    id="contact_name"
                    value={contactName}
                    onChange={(e) => { contactTouched.current = true; setContactName(e.target.value); }}
                    maxLength={CONTACT_NAME_MAX}
                    placeholder="e.g. Sam Smith (site supervisor)"
                  />
                  <p className="text-xs text-slate-400">Printed as &ldquo;Attn:&rdquo; on the invoice, in place of the customer&rsquo;s contact.</p>
                </div>
              )}
              {contactColumns && !form.job_id && form.customer_id && (
                <div className="space-y-2">
                  <Label htmlFor="invoice_site">Site <span className="font-normal text-slate-400">(optional)</span></Label>
                  <select
                    id="invoice_site"
                    value={siteId}
                    onChange={(e) => setSiteId(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
                  >
                    <option value="">No site</option>
                    {customerSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {[s.name, s.address_line1, s.suburb].filter(Boolean).join(" — ")}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-slate-400">Printed as the job site on the invoice.</p>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="customer_po">Customer PO number</Label>
                <Input
                  id="customer_po"
                  value={form.customer_po}
                  onChange={(e) => { setPoTouched(true); setField("customer_po", e.target.value); }}
                  maxLength={CUSTOMER_PO_MAX}
                  placeholder="e.g. 4500123"
                />
                {pickedPoInvoiced?.status === "full" ? (
                  <p className="text-xs font-medium text-red-600">
                    PO {pickedPo!.po_number} is already fully invoiced
                    ({pickedPoInvoiced.invoices.map((i) => (i.invoice_number ? `#${i.invoice_number}` : "an invoice")).join(", ")}).
                    Saving this makes a second invoice for it.
                  </p>
                ) : pickedPoInvoiced?.status === "part" ? (
                  <p className="text-xs text-orange-600">
                    PO {pickedPo!.po_number} has ${pickedPoInvoiced.invoiced.toLocaleString("en-AU", { minimumFractionDigits: 2 })} invoiced so far;
                    ${pickedPoInvoiced.remaining.toLocaleString("en-AU", { minimumFractionDigits: 2 })} left to claim.
                  </p>
                ) : poAlreadyInvoiced ? (
                  <p className="text-xs text-orange-600">
                    This PO already has an invoice{poAlreadyInvoiced !== "yes" ? ` (${poAlreadyInvoiced})` : ""}. Check before sending another.
                  </p>
                ) : null}
                {jobPos.length > 1 && (
                  <select
                    value={pickedPo?.id ?? ""}
                    onChange={(e) => {
                      const po = jobPos.find((p) => p.id === e.target.value);
                      if (!po) return;
                      setPoTouched(true);
                      setField("customer_po", po.po_number);
                    }}
                    className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm"
                    aria-label="Which builder PO this invoice is for"
                  >
                    <option value="" disabled>Which of this job&apos;s POs is this for?</option>
                    {jobPos.map((p) => (
                      <option key={p.id} value={p.id}>{p.po_number} — ${Number(p.total_value).toLocaleString("en-AU")}{(() => { const s = poInvoiceState(p, jobInvoices).status; return s === "full" ? " (invoiced)" : s === "part" ? " (part invoiced)" : ""; })()}</option>
                    ))}
                  </select>
                )}
                <p className="text-xs text-slate-400">From the job when it has one. Printed on the invoice and sent to Xero.</p>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Description of Works</Label>
              <Textarea
                value={form.work_description}
                onChange={e => { setWorkDescTouched(true); setField("work_description", e.target.value); }}
                placeholder="What was carried out on-site (shown to the customer on the invoice)..."
                rows={4}
              />
              <p className="text-xs text-slate-400">Pre-filled from the linked job&rsquo;s completion notes. Review before sending — this appears on the customer&rsquo;s invoice.</p>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={e => setField("notes", e.target.value)} placeholder="Payment terms, notes..." rows={2} />
            </div>
          </CardContent>
        </Card>

        <ProgressClaimFields
          value={claim}
          onChange={setClaim}
          jobId={form.job_id || null}
          subtotal={subtotal}
          builderPo={claimBuilderPo(jobPos, pickedPo)}
        />

        {unbilledVariations.filter(v => !addedVariationIds.includes(v.id)).length > 0 && (
          <Card className="border-orange-200 bg-orange-50/40">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2 text-orange-800">
                <GitPullRequestArrow className="w-4 h-4" />
                Unbilled variations on this job
              </CardTitle>
              <p className="text-xs text-orange-700/80">Approved extra work not yet on an invoice — add it now so it doesn't get missed.</p>
            </CardHeader>
            <CardContent className="space-y-2">
              {unbilledVariations.filter(v => !addedVariationIds.includes(v.id)).map(v => (
                <div key={v.id} className="flex items-center justify-between gap-3 bg-white rounded-md border px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 truncate">{v.variation_types?.name ?? v.custom_name}</p>
                    <p className="text-xs text-slate-500">
                      {v.quantity} {v.unit}{v.rate != null ? ` × $${Number(v.rate).toFixed(2)}` : ""} = ${Number(v.total_amount ?? 0).toFixed(2)}
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" className="gap-1.5 shrink-0" onClick={() => addVariationToInvoice(v)}>
                    <Plus className="w-3.5 h-3.5" />Add to invoice
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card className={errors.lineItems ? "border-red-400" : ""}>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Line Items</CardTitle>
              {prefilling ? (
                <p className="text-xs text-slate-400 mt-0.5">Pulling labour, call-out &amp; parts from the job…</p>
              ) : form.job_id ? (
                <p className="text-xs text-slate-400 mt-0.5">Pulled from the linked job — edit as needed before billing.</p>
              ) : null}
              {errors.lineItems && <p className="text-xs text-red-500 mt-0.5">Add at least one line item</p>}
            </div>
            <Select onValueChange={v => { const p = pricingItems.find(i => i.id === v); if (p) addFromCatalogue(p); }}>
              <SelectTrigger className="w-48 h-8 text-sm"><SelectValue placeholder="Add from catalogue" /></SelectTrigger>
              <SelectContent>{pricingItems.map(p => <SelectItem key={p.id} value={p.id}>{p.name} — ${p.unit_price}</SelectItem>)}</SelectContent>
            </Select>
          </CardHeader>
          <CardContent className="space-y-3">
            {lineItems.map((item, index) => (
              <div key={index} className="grid grid-cols-12 gap-2 items-start">
                <div className="col-span-5">
                  <Input value={item.name} onChange={e => setItem(index, "name", e.target.value)} placeholder="Item name" className="text-sm" />
                </div>
                <div className="col-span-3">
                  <Input value={item.description} onChange={e => setItem(index, "description", e.target.value)} placeholder="Description" className="text-sm" />
                </div>
                <div className="col-span-1">
                  <Input type="number" value={item.quantity} onChange={e => setItem(index, "quantity", e.target.value)} placeholder="Qty" className="text-sm" />
                </div>
                <div className="col-span-2">
                  <Input type="number" step="0.01" value={item.unit_price} onChange={e => setItem(index, "unit_price", e.target.value)} placeholder="Price" className="text-sm" />
                </div>
                <div className="col-span-1 flex justify-end pt-2">
                  <button aria-label="Remove this line" type="button" onClick={() => removeItem(index)} className="text-slate-400 hover:text-red-500 transition-colors">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="gap-2 mt-2"
              onClick={() => setLineItems(prev => [...prev, { name: "", description: "", quantity: "1", unit_price: "" }])}>
              <Plus className="w-3.5 h-3.5" />Add Row
            </Button>

            <div className="border-t pt-3 space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600"><span>Subtotal (ex GST)</span><span>${subtotal.toFixed(2)}</span></div>
              <div className="flex justify-between text-slate-600"><span>GST (10%)</span><span>${gst.toFixed(2)}</span></div>
              <div className="flex justify-between font-bold text-slate-900 text-base border-t pt-1.5"><span>Total</span><span>${total.toFixed(2)}</span></div>
            </div>
            {isNegativeInvoice(subtotal) && (
              <NegativeInvoiceNotice
                jobId={form.job_id || null}
                subtotal={subtotal}
                description={lineItems.find(i => (parseFloat(i.unit_price) || 0) * (parseFloat(i.quantity) || 0) < 0)?.name ?? ""}
              />
            )}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Link href="/dashboard/invoices"><Button variant="outline" type="button">Cancel</Button></Link>
          <Button type="submit" disabled={loading || isNegativeInvoice(subtotal)}>{loading ? "Saving..." : "Create Invoice"}</Button>
        </div>
      </form>
    </div>
  );
}
