"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { CustomerPicker } from "@/components/customer-picker";
import { moneyTotals } from "@/lib/replace-line-items";
import { userMessage } from "@/lib/user-message";
import { useFormDraft } from "@/lib/use-form-draft";
import { DraftBanner } from "@/components/ui/draft-banner";
import { unpricedLines } from "@/lib/quote-lines";

interface LineItem { name: string; description: string; quantity: string; unit_price: string; }

export default function NewQuotePage() {
  const router = useRouter();
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [jobs, setJobs] = useState<any[]>([]);
  const [pricingItems, setPricingItems] = useState<any[]>([]);

  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const blankForm = {
    title: params?.get("title") ?? "",
    customer_id: params?.get("customer_id") ?? "",
    job_id: params?.get("job_id") ?? "",
    valid_until: "",
    notes: "",
  };
  const blankLines: LineItem[] = [{ name: "", description: "", quantity: "1", unit_price: "" }];
  const [form, setForm] = useState(blankForm);
  const [lineItems, setLineItems] = useState<LineItem[]>(blankLines);
  const [errors, setErrors] = useState<Record<string, boolean>>({});

  // Unsaved draft (lib/form-draft.ts), kept in this browser. Opened from a
  // job or customer, the draft is that job's / customer's own.
  const draftScope = blankForm.job_id ? `job:${blankForm.job_id}` : blankForm.customer_id ? `customer:${blankForm.customer_id}` : "";
  const draft = useFormDraft({
    key: draftScope ? `draft:new-quote:${draftScope}` : "draft:new-quote",
    version: 1,
    value: { form, lineItems },
    blank: { form: blankForm, lineItems: blankLines },
    onRestore: (d) => {
      setForm({ ...blankForm, ...d.form });
      setLineItems(d.lineItems.length > 0 ? d.lineItems : blankLines);
    },
  });

  function startAgain() {
    draft.discard();
    setForm(blankForm);
    setLineItems(blankLines);
    setErrors({});
  }

  // Lines with a name but no price: these used to be dropped without a word on save.
  const missingPrice = unpricedLines(lineItems);

  useEffect(() => {
    async function load() {
      const { data: p } = await supabase.from("pricing_items").select("*").eq("is_active", true).order("name");
      setPricingItems(p ?? []);
    }
    load();
  }, []);

  useEffect(() => {
    async function loadJobs() {
      if (!form.customer_id) { setJobs([]); return; }
      const { data } = await supabase.from("jobs").select("id, job_number, title").eq("customer_id", form.customer_id);
      setJobs(data ?? []);
    }
    loadJobs();
  }, [form.customer_id]);

  function setField(field: string, value: string | null) {
    setForm(prev => ({ ...prev, [field]: value ?? "" }));
    if (errors[field]) setErrors(prev => ({ ...prev, [field]: false }));
  }

  function err(field: string) {
    return errors[field] ? "border-red-500 focus-visible:ring-red-500" : "";
  }

  function setItem(index: number, field: keyof LineItem, value: string) {
    setLineItems(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
    if (field === "name" && errors.lineItems) setErrors(prev => ({ ...prev, lineItems: false }));
    if (field === "unit_price" && errors.prices) setErrors(prev => ({ ...prev, prices: false }));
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
    if (missingPrice.size > 0) newErrors.prices = true;
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      toast.error("Check the highlighted fields.");
      return;
    }
    setLoading(true);

    const { data: { user } } = await supabase.auth.getUser();
    const { data: quote, error } = await supabase.from("quotes").insert({
      title: form.title,
      customer_id: form.customer_id,
      job_id: form.job_id || null,
      valid_until: form.valid_until || null,
      notes: form.notes || null,
      subtotal, tax_amount: gst, total,
      status: "draft",
      created_by: user?.id,
    }).select().single();

    if (error || !quote) { toast.error(userMessage(error, "Failed to create quote")); setLoading(false); return; }
    // The quote exists: its draft is done with.
    draft.clear();

    const validItems = lineItems.filter(i => i.name && i.unit_price);
    if (validItems.length > 0) {
      const { error: itemsError } = await supabase.from("quote_items").insert(validItems.map(i => ({
        quote_id: quote.id,
        name: i.name,
        description: i.description || null,
        quantity: parseFloat(i.quantity) || 1,
        unit_price: parseFloat(i.unit_price),
      })));

      // Discarded, this produced a quote header with no lines and a "Quote
      // created" toast — a $0 quote sent to a customer. The header is kept
      // (the user is navigated to it and can finish it) but the message has to
      // say what actually happened.
      if (itemsError) {
        toast.error(`Quote created, but its line items did not save: ${userMessage(itemsError, "the server didn't say why")}`);
        router.push(`/dashboard/quotes/${quote.id}`);
        return;
      }
    }

    toast.success("Quote created");
    router.refresh();
    router.push(`/dashboard/quotes/${quote.id}`);
  }

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/quotes">
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500"><ArrowLeft className="w-4 h-4" />Back</Button>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">New Quote</h1>
      </div>

      {draft.restoredAt && <DraftBanner savedAt={draft.restoredAt} onDiscard={startAgain} />}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <Card>
          <CardHeader><CardTitle className="text-base">Quote Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Title *</Label>
              <Input value={form.title} onChange={e => setField("title", e.target.value)} placeholder="e.g. Bathroom renovation — 123 Main St" className={err("title")} />
              {errors.title && <p className="text-xs text-red-500">Title is required</p>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Customer *</Label>
                <CustomerPicker
                  value={form.customer_id}
                  onChange={v => setField("customer_id", v)}
                  placeholder="Search customers..."
                  error={errors.customer_id}
                  allowCreate
                />
                {errors.customer_id && <p className="text-xs text-red-500">Customer is required</p>}
              </div>
              <div className="space-y-2">
                <Label>Linked Job</Label>
                <Select value={form.job_id} onValueChange={v => setField("job_id", v as string)} disabled={!form.customer_id}>
                  <SelectTrigger><SelectValue placeholder="Select job (optional)" /></SelectTrigger>
                  <SelectContent>{jobs.map(j => <SelectItem key={j.id} value={j.id}>#{j.job_number} — {j.title}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Valid Until</Label>
                <Input type="date" value={form.valid_until} onChange={e => setField("valid_until", e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={e => setField("notes", e.target.value)} placeholder="Terms, exclusions, notes..." rows={2} />
            </div>
          </CardContent>
        </Card>

        <Card className={errors.lineItems ? "border-red-400" : ""}>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Line Items</CardTitle>
              {errors.lineItems && <p className="text-xs text-red-500 mt-0.5">Add at least one line item</p>}
              {errors.prices && <p role="alert" className="text-xs text-red-500 mt-0.5">Give every named line a price (0 is fine)</p>}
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
                  <Input
                    type="number"
                    step="0.01"
                    value={item.unit_price}
                    onChange={e => setItem(index, "unit_price", e.target.value)}
                    placeholder="Price"
                    aria-label={`Price for ${item.name || "this line"}`}
                    aria-invalid={errors.prices && missingPrice.has(index)}
                    className={`text-sm ${errors.prices && missingPrice.has(index) ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                  />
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
          </CardContent>
        </Card>

        <div className="flex justify-end gap-3">
          <Link href="/dashboard/quotes"><Button variant="outline" type="button">Cancel</Button></Link>
          <Button type="submit" disabled={loading}>{loading ? "Saving..." : "Create Quote"}</Button>
        </div>
      </form>
    </div>
  );
}
