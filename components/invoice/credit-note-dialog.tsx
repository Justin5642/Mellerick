"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KeyboardSafeDialogContent } from "@/components/ui/keyboard-safe-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { cn, formatInvoiceNumber } from "@/lib/utils";
import {
  CREDIT_DESCRIPTION_MAX,
  CREDIT_REASON_LABELS,
  CREDIT_REASONS,
  creditRoom,
  creditTotals,
  lineAmount,
  validateCreditNote,
  type CreditNoteRow,
  type CreditReason,
} from "@/lib/credit-notes";

// Issue a credit note to the builder (0139, a draft until applied). Office/admin.
// Pick why, say what was taken off, tick the invoice's lines that come off (or
// add your own), choose the builder PO it relates to, and optionally lower that
// PO's value by the same amount — then POST /api/invoices/[id]/credit-notes.
// A credit note can't be changed once issued (only voided), so it asks first.

export interface CreditInvoice {
  id: string;
  invoice_number: number | string;
  subtotal: number | string | null;
  tax_amount: number | string | null;
  tax_rate?: number | string | null;
  customer_po: string | null;
  invoice_items?: { id: string; name: string; description?: string | null; quantity: number | string; unit_price: number | string }[];
}

export interface CreditPo {
  id: string;
  po_number: string;
  total_value: number | string | null;
}

interface LineState {
  key: string;
  itemId: string | null;
  name: string;
  description: string;
  quantity: string;
  unit_price: string;
}

const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let keySeq = 0;
const newKey = () => `l${++keySeq}`;

export function CreditNoteDialog({
  open,
  onOpenChange,
  invoice,
  pos,
  credits,
  prefill,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice: CreditInvoice;
  pos: CreditPo[];
  credits: CreditNoteRow[];
  /** From a minus amount on New / Edit Invoice: start with this as a line (lib/negative-invoice.ts). */
  prefill?: { amount: number; description: string } | null;
  onIssued: () => void;
}) {
  const defaultPo = useMemo(
    () => pos.find((p) => p.po_number.trim().toLowerCase() === (invoice.customer_po ?? "").trim().toLowerCase())?.id ?? (pos.length === 1 ? pos[0].id : ""),
    [pos, invoice.customer_po]
  );
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState<CreditReason>("po_item_removed");
  const [description, setDescription] = useState("");
  const [poId, setPoId] = useState(defaultPo);
  const [lowerPo, setLowerPo] = useState(true);
  const [lines, setLines] = useState<LineState[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setClientId(crypto.randomUUID());
    setReason("po_item_removed");
    setDescription(prefill?.description ?? "");
    setPoId(defaultPo);
    setLowerPo(true);
    setLines(
      prefill
        ? [{ key: newKey(), itemId: null, name: prefill.description || "Credit", description: "", quantity: "1", unit_price: prefill.amount.toFixed(2) }]
        : []
    );
    setError(null);
    // prefill is read when the dialog opens; a new object each render mustn't reset it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultPo]);

  const items = invoice.invoice_items ?? [];
  const parsed = lines.map((l) => ({ quantity: Number(l.quantity) || 0, unit_price: Number(l.unit_price) || 0 }));
  const totals = creditTotals(parsed.filter((l) => l.quantity > 0), invoice);
  const room = creditRoom(invoice.subtotal, credits);
  const over = totals.subtotal > room + 0.0001;
  const po = pos.find((p) => p.id === poId) ?? null;
  const poValue = Number(po?.total_value ?? 0);
  const poAfter = Math.max(0, Math.round((poValue - totals.subtotal) * 100) / 100);

  function toggleItem(item: NonNullable<CreditInvoice["invoice_items"]>[number]) {
    setError(null);
    setLines((prev) =>
      prev.some((l) => l.itemId === item.id)
        ? prev.filter((l) => l.itemId !== item.id)
        : [
            ...prev,
            {
              key: newKey(),
              itemId: item.id,
              name: item.name,
              description: item.description ?? "",
              quantity: String(Number(item.quantity)),
              unit_price: Number(item.unit_price).toFixed(2),
            },
          ]
    );
  }

  function update(key: string, patch: Partial<LineState>) {
    setError(null);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  async function issue() {
    const checked = validateCreditNote({ reason, description, lines });
    if (!checked.ok) return setError(checked.error);
    if (over) return setError(`That's more than is left to credit on this invoice (${money(room)} ex GST).`);
    const ok = await confirmDialog({
      title: `Issue a credit note for ${money(totals.total)}?`,
      message:
        `It credits ${formatInvoiceNumber(invoice.invoice_number)} by ${money(totals.total)} inc GST` +
        (po && lowerPo ? ` and lowers PO ${po.po_number} from ${money(poValue)} to ${money(poAfter)} ex GST` : "") +
        ". A credit note can't be changed afterwards — only voided.",
      confirmLabel: "Issue credit note",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/credit-notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: clientId,
          reason: checked.reason,
          description: checked.description,
          purchaseOrderId: po?.id ?? null,
          lowerPo: !!po && lowerPo,
          lines: checked.lines,
        }),
      });
      const answer = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(answer?.error ?? "Couldn't issue the credit note. Try again.");
        return;
      }
      toast.success("Credit note issued — send it to the builder from the Credit notes card.");
      onIssued();
      onOpenChange(false);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <KeyboardSafeDialogContent
        className="sm:max-w-2xl"
        header={
          <DialogHeader>
            <DialogTitle>Credit note to the builder</DialogTitle>
            <DialogDescription>
              Against {formatInvoiceNumber(invoice.invoice_number)} · {money(room)} ex GST left to credit
            </DialogDescription>
          </DialogHeader>
        }
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button onClick={issue} disabled={saving || lines.length === 0 || over}>
              {saving ? "Issuing…" : `Issue credit note${totals.total > 0 ? ` — ${money(totals.total)}` : ""}`}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label>Why</Label>
            <div role="radiogroup" aria-label="Why" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {CREDIT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={reason === r}
                  onClick={() => { setReason(r); setError(null); }}
                  className={cn(
                    "rounded-md border px-3 py-2 text-left text-sm",
                    reason === r ? "border-blue-500 bg-blue-50 font-medium text-blue-900" : "border-slate-200 hover:bg-slate-50"
                  )}
                >
                  {CREDIT_REASON_LABELS[r]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cn-description">What was taken off (prints on the credit note)</Label>
            <Textarea
              id="cn-description"
              value={description}
              maxLength={CREDIT_DESCRIPTION_MAX}
              rows={2}
              onChange={(e) => { setDescription(e.target.value); setError(null); }}
              placeholder="e.g. Builder removed the stormwater pit from PO 2542-1 (variation 14)"
            />
          </div>

          {items.length > 0 && (
            <div className="space-y-1.5">
              <Label>Tick what comes off this invoice</Label>
              <div className="divide-y rounded-md border">
                {items.map((item) => {
                  const ticked = lines.some((l) => l.itemId === item.id);
                  return (
                    <label key={item.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                      <input type="checkbox" className="h-4 w-4" checked={ticked} onChange={() => toggleItem(item)} />
                      <span className="flex-1">
                        <span className="font-medium">{item.name}</span>
                        {item.description ? <span className="block text-xs text-slate-500">{item.description}</span> : null}
                      </span>
                      <span className="text-slate-500">
                        {Number(item.quantity)} × {money(Number(item.unit_price))}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Credit lines (ex GST)</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1"
                onClick={() => setLines((prev) => [...prev, { key: newKey(), itemId: null, name: "", description: "", quantity: "1", unit_price: "" }])}
              >
                <Plus className="h-3.5 w-3.5" /> Add a line
              </Button>
            </div>
            {lines.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-slate-500">
                Tick a line above, or add one — part of a line is fine (change the quantity or price).
              </p>
            ) : (
              <div className="space-y-2">
                {lines.map((l) => (
                  <div key={l.key} className="grid grid-cols-12 items-center gap-2 rounded-md border p-2">
                    <Input
                      aria-label="What"
                      className="col-span-12 sm:col-span-6"
                      value={l.name}
                      placeholder="What's credited"
                      onChange={(e) => update(l.key, { name: e.target.value })}
                    />
                    <Input
                      aria-label="Quantity"
                      className="col-span-3 sm:col-span-2 text-right"
                      inputMode="decimal"
                      value={l.quantity}
                      onChange={(e) => update(l.key, { quantity: e.target.value })}
                    />
                    <Input
                      aria-label="Unit price ex GST"
                      className="col-span-4 sm:col-span-2 text-right"
                      inputMode="decimal"
                      value={l.unit_price}
                      placeholder="0.00"
                      onChange={(e) => update(l.key, { unit_price: e.target.value })}
                    />
                    <span className="col-span-3 sm:col-span-1 text-right text-sm font-medium">
                      {money(lineAmount(Number(l.quantity) || 0, Number(l.unit_price) || 0))}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${l.name || "line"}`}
                      className="col-span-2 sm:col-span-1 flex h-9 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                      onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {pos.length > 0 && (
            <div className="space-y-2 rounded-md bg-slate-50 p-3">
              <Label htmlFor="cn-po">Builder PO it relates to</Label>
              <select
                id="cn-po"
                className="h-10 w-full rounded-md border bg-white px-3 text-sm"
                value={poId}
                onChange={(e) => setPoId(e.target.value)}
              >
                <option value="">No PO</option>
                {pos.map((p) => (
                  <option key={p.id} value={p.id}>
                    PO {p.po_number} — {money(Number(p.total_value) || 0)} ex GST
                  </option>
                ))}
              </select>
              {po && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={lowerPo} onChange={(e) => setLowerPo(e.target.checked)} />
                  <span>
                    Lower PO {po.po_number}&apos;s value by the credit
                    {totals.subtotal > 0 ? ` (${money(poValue)} → ${money(poAfter)} ex GST)` : ""} — so it doesn&apos;t
                    show as waiting to be invoiced.
                  </span>
                </label>
              )}
            </div>
          )}

          <div className="space-y-1 rounded-md border bg-slate-50 px-4 py-3 text-sm">
            <div className="flex justify-between text-slate-600"><span>Credit ex GST</span><span>{money(totals.subtotal)}</span></div>
            <div className="flex justify-between text-slate-600"><span>GST</span><span>{money(totals.tax)}</span></div>
            <div className="flex justify-between border-t pt-1 font-semibold"><span>Total credit inc GST</span><span>−{money(totals.total)}</span></div>
            {over && <p className="pt-1 text-red-600">Only {money(room)} ex GST is left to credit on this invoice.</p>}
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
      </KeyboardSafeDialogContent>
    </Dialog>
  );
}
