"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Ban, CheckCircle2, FileDown, Mail, ReceiptText, Send } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { KeyboardSafeDialogContent } from "@/components/ui/keyboard-safe-dialog";
import { ADMIN_ONLY_HINT } from "@/lib/admin-only";
import { formatDate } from "@/lib/date";
import {
  creditReasonLabel,
  creditRoom,
  formatCreditNumber,
  invoiceNet,
  type CreditNoteLineRow,
  type CreditNoteRow,
} from "@/lib/credit-notes";
import { parseCreditPrefill } from "@/lib/negative-invoice";
import { CreditNoteDialog, type CreditInvoice, type CreditPo } from "./credit-note-dialog";

// The invoice page's Credit notes card (0139, a draft until applied): what the
// invoice was, what's been credited, what it is now and what's still to pay —
// then every credit note with why, its lines, the PO change, and PDF / Email /
// Xero / Void. Office/admin pages only; RLS returns nothing to anyone else.

const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function call(url: string, init: RequestInit): Promise<{ ok: boolean; body: any }> {
  try {
    const res = await fetch(url, init);
    return { ok: res.ok, body: await res.json().catch(() => null) };
  } catch {
    return { ok: false, body: { error: "Couldn't reach the server. Try again." } };
  }
}

export function InvoiceCreditNotes({
  invoice,
  pos,
  credits,
  linesByNote,
  xeroConnected,
  canPushXero,
}: {
  invoice: CreditInvoice & { total: number | string | null; amount_paid?: number | string | null; status: string; customers?: { email?: string | null } | null };
  pos: CreditPo[];
  /** null = credit notes aren't switched on yet (0139). */
  credits: CreditNoteRow[] | null;
  linesByNote: Record<string, CreditNoteLineRow[]>;
  xeroConnected: boolean;
  canPushXero: boolean;
}) {
  const router = useRouter();
  const [issueOpen, setIssueOpen] = useState(false);
  const [sendFor, setSendFor] = useState<CreditNoteRow | null>(null);
  const [voidFor, setVoidFor] = useState<CreditNoteRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const room = credits ? creditRoom(invoice.subtotal, credits) : 0;
  const blocked =
    invoice.status === "draft"
      ? "This invoice hasn't been sent — change the invoice instead."
      : invoice.status === "cancelled"
        ? "This invoice is cancelled."
        : Number(invoice.subtotal) < 0
          ? "This invoice is below $0. A credit note goes on the invoice it reduces — delete this one, then open that invoice and press Issue credit note."
          : room <= 0
            ? "The whole invoice has been credited."
            : null;

  // Arrived from New / Edit Invoice with a minus amount (?credit=200): open the
  // dialog once, holding that amount as a line (lib/negative-invoice.ts).
  const searchParams = useSearchParams();
  const prefill = parseCreditPrefill(searchParams.get("credit"), searchParams.get("credit_desc"));
  const [prefillUsed, setPrefillUsed] = useState(false);
  useEffect(() => {
    if (prefill && !prefillUsed && credits !== null && !blocked) {
      setPrefillUsed(true);
      setIssueOpen(true);
    }
  }, [prefill, prefillUsed, credits, blocked]);

  if (credits === null) {
    return (
      <Card>
        <CardHeader><CardTitle className="text-sm">Credit notes</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-slate-400">Credit notes aren&apos;t switched on yet.</p></CardContent>
      </Card>
    );
  }

  const net = invoiceNet(invoice, credits);

  async function pushXero(c: CreditNoteRow) {
    setBusy(c.id);
    const { ok, body } = await call(`/api/credit-notes/${c.id}/xero`, { method: "POST" });
    setBusy(null);
    if (!ok) return toast.error(body?.error ?? "Couldn't send it to Xero. Try again.");
    if (body?.notice) toast.warning(body.notice, { duration: 10000 });
    else toast.success(`In Xero${body?.xeroNumber ? ` as ${body.xeroNumber}` : ""} and applied to the invoice.`);
    router.refresh();
  }

  return (
    <Card id="credit-notes">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-sm flex items-center gap-2">
          <ReceiptText className="h-4 w-4" /> Credit notes
        </CardTitle>
        <Button size="sm" variant="outline" onClick={() => setIssueOpen(true)} disabled={!!blocked} title={blocked ?? undefined}>
          Issue credit note
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* The reason the button is greyed out, on screen — a tooltip never shows on a tablet (Emma, 11 Dec 2026). */}
        {blocked && <p className="text-sm text-slate-600">Why you can&apos;t issue one here: {blocked}</p>}
        {credits.length > 0 && (
          <div className="grid grid-cols-2 gap-3 rounded-md bg-slate-50 p-3 text-sm sm:grid-cols-5">
            <Fig label="Invoiced" value={money(net.invoiced)} />
            <Fig label="Credited" value={`−${money(net.credited)}`} tone="text-red-600" />
            <Fig label="Invoice now" value={money(net.net)} bold />
            <Fig label="Paid" value={money(net.paid)} />
            {net.overpaid > 0 ? (
              <Fig label="Paid too much" value={money(net.overpaid)} tone="text-amber-700" bold />
            ) : (
              <Fig label="Still to pay" value={money(net.owing)} bold />
            )}
          </div>
        )}
        {credits.length > 0 && net.overpaid > 0 && (
          <p className="text-xs text-amber-700">
            The builder has paid more than this invoice now comes to — refund the difference or hold it against their next invoice.
          </p>
        )}

        {credits.length === 0 ? (
          <p className="text-sm text-slate-500">
            None. If the builder takes something off their PO after this was invoiced, issue a credit note here — it&apos;s numbered,
            printed, emailed and sent to Xero, and every step shows in the log.
          </p>
        ) : (
          <ul className="space-y-3">
            {credits.map((c) => {
              const isVoid = c.status === "void";
              const lines = linesByNote[c.id] ?? [];
              return (
                <li key={c.id} className={`rounded-md border p-3 text-sm ${isVoid ? "bg-slate-50 opacity-70" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">
                        <span className={isVoid ? "line-through" : ""}>{formatCreditNumber(c.credit_number)}</span>
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                          {creditReasonLabel(c.reason)}
                        </span>
                        {isVoid ? (
                          <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-700">Void</span>
                        ) : c.xero_credit_note_id ? (
                          <span className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-green-700">
                            <CheckCircle2 className="h-3.5 w-3.5" /> In Xero{c.xero_allocated ? " · applied" : " · not applied"}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatDate(c.issued_on)}
                        {c.po_number ? ` · PO ${c.po_number}` : ""}
                      </p>
                    </div>
                    <p className={`font-semibold ${isVoid ? "text-slate-400 line-through" : "text-red-600"}`}>−{money(Number(c.total))}</p>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-slate-700">{c.description}</p>
                  {c.po_value_before != null && c.po_value_after != null && (
                    <p className="mt-1 text-xs text-slate-500">
                      PO {c.po_number} value lowered {money(Number(c.po_value_before))} → {money(Number(c.po_value_after))} ex GST
                    </p>
                  )}
                  {isVoid && c.void_reason && <p className="mt-1 text-xs text-red-700">Void: {c.void_reason}</p>}
                  {lines.length > 0 && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-slate-500">
                        {lines.length} line{lines.length === 1 ? "" : "s"} · {money(Number(c.subtotal))} ex GST + {money(Number(c.tax_amount))} GST
                      </summary>
                      <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                        {lines.map((l) => (
                          <li key={l.id} className="flex justify-between gap-2">
                            <span>{l.name} · {Number(l.quantity)} × {money(Number(l.unit_price))}</span>
                            <span>{money(Number(l.amount))}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <a href={`/api/credit-notes/${c.id}/pdf`} target="_blank" rel="noreferrer">
                      <Button size="sm" variant="outline" className="gap-1.5"><FileDown className="h-3.5 w-3.5" /> PDF</Button>
                    </a>
                    {!isVoid && (
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setSendFor(c)}>
                        <Mail className="h-3.5 w-3.5" /> Email to builder
                      </Button>
                    )}
                    {!isVoid && xeroConnected && !(c.xero_credit_note_id && c.xero_allocated) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        disabled={!canPushXero || busy === c.id}
                        title={canPushXero ? undefined : ADMIN_ONLY_HINT}
                        onClick={() => pushXero(c)}
                      >
                        <Send className="h-3.5 w-3.5" />
                        {busy === c.id ? "Sending…" : c.xero_credit_note_id ? "Apply in Xero" : "Send to Xero"}
                      </Button>
                    )}
                    {!isVoid && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-red-200 text-red-600 hover:bg-red-50"
                        onClick={() => setVoidFor(c)}
                      >
                        <Ban className="h-3.5 w-3.5" /> Void
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <CreditNoteDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        invoice={invoice}
        pos={pos}
        credits={credits}
        prefill={prefillUsed ? prefill : null}
        onIssued={() => router.refresh()}
      />
      <SendCreditDialog note={sendFor} defaultTo={invoice.customers?.email ?? ""} onClose={() => setSendFor(null)} onSent={() => router.refresh()} />
      <VoidCreditDialog note={voidFor} onClose={() => setVoidFor(null)} onVoided={() => router.refresh()} />
    </Card>
  );
}

function Fig({ label, value, tone, bold }: { label: string; value: string; tone?: string; bold?: boolean }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`${bold ? "font-semibold" : ""} ${tone ?? ""}`}>{value}</p>
    </div>
  );
}

function SendCreditDialog({ note, defaultTo, onClose, onSent }: { note: CreditNoteRow | null; defaultTo: string; onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState(defaultTo);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!note) return;
    setSending(true);
    setError(null);
    const { ok, body } = await call(`/api/credit-notes/${note.id}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, message }),
    });
    setSending(false);
    if (!ok) return setError(body?.error ?? "Couldn't send it. Try again.");
    toast.success(`${formatCreditNumber(note.credit_number)} emailed to ${(body?.sentTo ?? [to]).join(", ")}`);
    onSent();
    onClose();
  }

  return (
    <Dialog open={!!note} onOpenChange={(o) => { if (!o && !sending) onClose(); }}>
      <KeyboardSafeDialogContent
        className="sm:max-w-md"
        header={
          <DialogHeader>
            <DialogTitle>Email {note ? formatCreditNumber(note.credit_number) : ""}</DialogTitle>
            <DialogDescription>The credit note PDF goes with it. Replies come to the office.</DialogDescription>
          </DialogHeader>
        }
        footer={
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={onClose} disabled={sending}>Cancel</Button>
            <Button onClick={send} disabled={sending || !to.trim()}>{sending ? "Sending…" : "Send email"}</Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="cn-to">Send to</Label>
            <Input id="cn-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="accounts@builder.com.au" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cn-msg">Message (optional)</Label>
            <Textarea id="cn-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
      </KeyboardSafeDialogContent>
    </Dialog>
  );
}

function VoidCreditDialog({ note, onClose, onVoided }: { note: CreditNoteRow | null; onClose: () => void; onVoided: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!note) return;
    setSaving(true);
    setError(null);
    const { ok, body } = await call(`/api/credit-notes/${note.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "void", reason }),
    });
    setSaving(false);
    if (!ok) return setError(body?.error ?? "Couldn't void it. Try again.");
    toast.success(
      body?.inXero
        ? `${formatCreditNumber(note.credit_number)} voided — void it in Xero too.`
        : `${formatCreditNumber(note.credit_number)} voided.`,
      { duration: body?.inXero ? 10000 : 4000 }
    );
    setReason("");
    onVoided();
    onClose();
  }

  return (
    <Dialog open={!!note} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <KeyboardSafeDialogContent
        className="sm:max-w-md"
        header={
          <DialogHeader>
            <DialogTitle>Void {note ? formatCreditNumber(note.credit_number) : ""}?</DialogTitle>
            <DialogDescription>
              It stays on record, marked void, and no longer comes off the invoice. Void is final — issue a new one if needed.
              {note?.xero_credit_note_id ? " It's in Xero — void it there too." : ""}
              {note?.po_value_after != null ? " The PO's value isn't put back — change it on the job's PO tab if needed." : ""}
            </DialogDescription>
          </DialogHeader>
        }
        footer={
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700" onClick={save} disabled={saving || !reason.trim()}>
              {saving ? "Voiding…" : "Void credit note"}
            </Button>
          </div>
        }
      >
        <div className="space-y-1.5">
          <Label htmlFor="cn-void">Why</Label>
          <Textarea id="cn-void" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Raised against the wrong invoice" />
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
      </KeyboardSafeDialogContent>
    </Dialog>
  );
}
