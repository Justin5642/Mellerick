"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter, useParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CUSTOMER_PO_MAX, normalizeCustomerPo } from "@/lib/customer-po";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { FormSkeleton } from "@/components/ui/loading-skeletons";
import { replaceLineItems, moneyTotals } from "@/lib/replace-line-items";
import { ProgressClaimFields, emptyClaimDraft, claimColumns, claimDraftFromInvoice, type ClaimDraft } from "@/components/invoice/progress-claim-fields";
import { PaymentTermsField } from "@/components/invoice/payment-terms-field";
import { melbourneDay } from "@/lib/invoice-terms";
import { CONTACT_NAME_MAX, invoiceContactColumns, isMissingInvoiceContactColumn, withoutContactColumns } from "@/lib/invoice-contact";
import { userMessage } from "@/lib/user-message";
import { isNegativeInvoice } from "@/lib/negative-invoice";
import { NegativeInvoiceNotice } from "@/components/invoice/negative-invoice-notice";

// `source` rides along unchanged so lines built by "Apply hourly rate" stay
// marked as hours lines when this screen re-saves them (0098). Without it a
// re-apply would no longer find and replace them, and would bill twice.
interface LineItem { id?: string; name: string; description: string; quantity: string; unit_price: string; source?: string | null; }

export default function EditInvoicePage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [pricingItems, setPricingItems] = useState<any[]>([]);
  const [form, setForm] = useState({ title: "", customer_id: "", customer_name: "", due_date: "", notes: "", work_description: "", customer_po: "" });
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [claim, setClaim] = useState<ClaimDraft>(emptyClaimDraft);
  const [jobId, setJobId] = useState<string | null>(null);
  // Contact / supervisor and a manual invoice's site (0127, drafted): only when the
  // loaded row has the columns (hidden before 0127 is applied).
  const [contactColumns, setContactColumns] = useState(false);
  const [contactName, setContactName] = useState("");
  const [siteId, setSiteId] = useState("");
  const [customerSites, setCustomerSites] = useState<{ id: string; name: string | null; address_line1: string | null; suburb: string | null }[]>([]);
  // Hours lines as loaded, to notice one being removed (see handleSubmit).
  const [originalHoursLines, setOriginalHoursLines] = useState(0);
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  // Payment terms count from the day the invoice was raised.
  const [invoiceDay, setInvoiceDay] = useState(() => melbourneDay(new Date()));

  useEffect(() => {
    async function load() {
      const [{ data: invoice }, { data: pricing }] = await Promise.all([
        supabase.from("invoices").select("*, invoice_items(*)").eq("id", id).single(),
        supabase.from("pricing_items").select("*").eq("is_active", true).order("name"),
      ]);
      if (invoice) {
        setForm({
          title: invoice.title,
          customer_id: invoice.customer_id,
          customer_name: "",
          due_date: invoice.due_date ? invoice.due_date.split("T")[0] : "",
          notes: invoice.notes ?? "",
          work_description: invoice.work_description ?? "",
          customer_po: invoice.customer_po ?? "",
        });
        setClaim(claimDraftFromInvoice(invoice));
        if (invoice.created_at) setInvoiceDay(melbourneDay(new Date(invoice.created_at)));
        setJobId(invoice.job_id ?? null);
        if ("contact_name" in invoice) {
          setContactColumns(true);
          setContactName(invoice.contact_name ?? "");
          setSiteId(invoice.site_id ?? "");
          if (!invoice.job_id) {
            // Active sites, plus the one already on the invoice if archived.
            const sitesQuery = supabase.from("sites").select("id, name, address_line1, suburb").eq("customer_id", invoice.customer_id);
            const { data: sites } = await (invoice.site_id
              ? sitesQuery.or(`is_active.eq.true,id.eq.${invoice.site_id}`)
              : sitesQuery.eq("is_active", true)
            ).order("name");
            setCustomerSites((sites as any) ?? []);
          }
        }
        setOriginalHoursLines((invoice.invoice_items ?? []).filter((i: any) => i.source === "hours").length);
        setLineItems((invoice.invoice_items ?? []).map((i: any) => ({
          id: i.id,
          name: i.name,
          description: i.description ?? "",
          quantity: String(i.quantity),
          unit_price: String(i.unit_price),
          source: i.source ?? null,
        })));
      }
      setPricingItems(pricing ?? []);
      setFetching(false);
    }
    load();
  }, [id]);

  function setField(field: string, value: string) {
    setForm(prev => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors(prev => ({ ...prev, [field]: false }));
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

  // Displayed figures come from the same rounding the save uses, so the screen
  // cannot show a total a cent away from the one that gets stored.
  const { subtotal, tax: gst, total } = moneyTotals(
    lineItems.map(i => ({ quantity: parseFloat(i.quantity) || 0, unit_price: parseFloat(i.unit_price) || 0 }))
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const newErrors: Record<string, boolean> = {};
    if (!form.title.trim()) newErrors.title = true;
    if (lineItems.every(i => !i.name)) newErrors.lineItems = true;
    if (Object.keys(newErrors).length > 0) { setErrors(newErrors); return; }
    // A minus total is a credit note on the invoice it reduces, never a tax invoice (lib/negative-invoice.ts).
    if (isNegativeInvoice(subtotal)) { toast.error("This adds up to less than $0 — issue a credit note instead (see the red box)."); return; }
    const claimCols = claimColumns(claim);
    if (!claimCols.ok) { toast.error(claimCols.error); return; }
    setLoading(true);

    // Line items first, and BEFORE the totals. This used to delete every line
    // and re-insert, with all three results discarded and an unconditional
    // "Invoice updated" — so a refused insert destroyed the lines of an invoice
    // a customer may already have received, then navigated away from the only
    // remaining copy. See lib/replace-line-items.ts.
    const validItems = lineItems
      .filter(i => i.name && i.unit_price)
      .map(i => ({
        name: i.name,
        description: i.description || null,
        quantity: parseFloat(i.quantity) || 1,
        unit_price: parseFloat(i.unit_price),
        source: i.source ?? null,
      }));

    const replaced = await replaceLineItems(supabase, "invoice_items", "invoice_id", id, validItems);
    if (!replaced.ok) {
      toast.error(replaced.error);
      setLoading(false);
      return;
    }

    // Hours lines are tied to the time entries they bill (0098). Removing one
    // here used to leave those entries marked billed on this invoice — never
    // charged, yet counted as billed everywhere and locked against edits
    // (audit, 15 Nov 2026). If any hours line was removed, un-bill all of
    // this invoice's hours: apply_invoice_hours with no lines does exactly
    // that, and the office re-applies the rate on the invoice page.
    const hoursBefore = originalHoursLines;
    const hoursAfter = validItems.filter(i => i.source === "hours").length;
    let hoursUnbilled = false;
    if (hoursAfter < hoursBefore) {
      const { error: unbillError } = await supabase.rpc("apply_invoice_hours", { p_invoice_id: id, p_lines: [] });
      if (unbillError) {
        toast.error(`Line items saved, but the removed hours are still marked as billed on this invoice (${userMessage(unbillError, "the server didn't say why")}). Open the invoice and re-apply the hourly rate.`);
        setLoading(false);
        return;
      }
      hoursUnbilled = true;
    }

    // Totals second, derived from the items that actually landed and rounded to
    // cents so subtotal + GST equals total on the printed invoice.
    // Un-billing removed EVERY hours line (the RPC replaces them as a set), so
    // the totals must leave out any that were kept on screen.
    const totals = moneyTotals(hoursUnbilled ? validItems.filter(i => i.source !== "hours") : validItems);
    const header = {
      title: form.title,
      due_date: form.due_date || null,
      notes: form.notes || null,
      work_description: form.work_description || null,
      customer_po: normalizeCustomerPo(form.customer_po),
      ...claimCols.columns,
      subtotal: totals.subtotal, tax_amount: totals.tax, total: totals.total,
      ...invoiceContactColumns({ columnsPresent: contactColumns, contactName, siteId, jobId }),
    };
    let { error: headerError } = await supabase.from("invoices").update(header).eq("id", id);
    if (headerError && isMissingInvoiceContactColumn(headerError)) {
      ({ error: headerError } = await supabase.from("invoices").update(withoutContactColumns(header)).eq("id", id));
    }

    if (headerError) {
      // The lines are correct; only the header failed. Say which, because
      // "saved" here would leave totals that disagree with the lines below them.
      toast.error(`Line items saved, but the invoice totals did not update: ${userMessage(headerError, "the server didn't say why")}`);
      setLoading(false);
      return;
    }

    toast.success("Invoice updated");
    if (hoursUnbilled) {
      toast.warning("The job's hours are no longer on this invoice. Use Apply hourly rate on the invoice to bill them again.", { duration: 12000 });
    }
    router.push(`/dashboard/invoices/${id}`);
  }

  if (fetching) return <FormSkeleton />;

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <Link prefetch={false} href={`/dashboard/invoices/${id}`}>
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500"><ArrowLeft className="w-4 h-4" />Back</Button>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Edit Invoice</h1>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Invoice Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input value={form.title} onChange={e => setField("title", e.target.value)} className={err("title")} />
              {errors.title && <p className="text-xs text-red-500">Title is required</p>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    onChange={(e) => setContactName(e.target.value)}
                    maxLength={CONTACT_NAME_MAX}
                    placeholder="e.g. Sam Smith (site supervisor)"
                  />
                  <p className="text-xs text-slate-400">Printed as &ldquo;Attn:&rdquo; on the invoice, in place of the customer&rsquo;s contact.</p>
                </div>
              )}
              {contactColumns && !jobId && (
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
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="customer_po">Customer PO number</Label>
                <Input
                  id="customer_po"
                  value={form.customer_po}
                  onChange={(e) => setField("customer_po", e.target.value)}
                  maxLength={CUSTOMER_PO_MAX}
                  placeholder="e.g. 4500123"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Description of Works</Label>
              <Textarea
                value={form.work_description}
                onChange={e => setField("work_description", e.target.value)}
                placeholder="What was carried out on-site (shown to the customer on the invoice)..."
                rows={4}
              />
              <p className="text-xs text-slate-400">Shown to the customer as &ldquo;Work Carried Out&rdquo; on the invoice.</p>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={e => setField("notes", e.target.value)} rows={2} />
            </div>
          </CardContent>
        </Card>

        {/* Mounted after the invoice has loaded (fetching gate above), so it
            starts from the saved figures and never prefills over them. */}
        <ProgressClaimFields value={claim} onChange={setClaim} jobId={jobId} currentInvoiceId={id} subtotal={subtotal} />

        <Card>
          <CardHeader className={`flex flex-row items-center justify-between pb-3 ${errors.lineItems ? "border-b border-red-200" : ""}`}>
            <div>
              <CardTitle className="text-base">Line Items</CardTitle>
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
                jobId={jobId}
                subtotal={subtotal}
                description={lineItems.find(i => (parseFloat(i.unit_price) || 0) * (parseFloat(i.quantity) || 0) < 0)?.name ?? ""} excludeInvoiceId={id}
              />
            )}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Link prefetch={false} href={`/dashboard/invoices/${id}`}><Button variant="outline" type="button">Cancel</Button></Link>
          <Button type="submit" disabled={loading || isNegativeInvoice(subtotal)}>{loading ? "Saving..." : "Save Changes"}</Button>
        </div>
      </form>
    </div>
  );
}
