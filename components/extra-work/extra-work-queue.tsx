"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Clock3, Hammer, ImageIcon, Package, AlertTriangle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/ui/empty-state";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { userMessage } from "@/lib/user-message";
import { formatDateTime } from "@/lib/date";
import { EXTRA_WORK_OUTCOMES, EXTRA_WORK_OUTCOME_LABEL, type ExtraWorkOutcome } from "@/lib/extra-work";
import type { QueueItem } from "@/lib/extra-work-office";

// The office's Extra work queue (0144, a draft). Office/admin only: amounts
// are typed here (a charge, an estimate). Every write goes through the API
// (POST /api/extra-work/[id]/ok and /decide), which runs as the caller.

const OUTCOME_HELP: Record<ExtraWorkOutcome, string> = {
  charge: "Bill it now: an approved, priced variation that goes on the job's draft invoice.",
  variation: "Price it for the client to approve in writing first (recorded on the job's Variations tab).",
  rework: "Our fault or under warranty: logged as a mistake, its time as the cost.",
  absorb: "Not charged and not a mistake — say why.",
};

const hoursText = (h: number | null, running: number) => {
  const parts: string[] = [];
  if (h != null && h > 0) parts.push(`${Math.round(h * 100) / 100} h`);
  if (running > 0) parts.push(`${running} still clocked on`);
  return parts.length ? parts.join(" · ") : "No time recorded";
};

async function post(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : "Something went wrong. Try again.");
  return json;
}

export function ExtraWorkQueue({ items }: { items: QueueItem[] }) {
  if (items.length === 0) {
    return <EmptyState icon={Hammer} title="Nothing waiting" hint="Extra work the crew send in shows up here." />;
  }
  return (
    <div className="space-y-4">
      {items.map((item) => (
        <ExtraWorkCard key={item.entry.id} item={item} />
      ))}
    </div>
  );
}

function ExtraWorkCard({ item }: { item: QueueItem }) {
  const router = useRouter();
  const { entry, job } = item;
  const okRequest = entry.status === "waiting_ok";
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState("");
  const [outcome, setOutcome] = useState<ExtraWorkOutcome | null>(null);
  const [note, setNote] = useState(entry.note ?? "");
  const [amount, setAmount] = useState("");
  const [estimate, setEstimate] = useState("");
  const [reason, setReason] = useState("");

  async function answer(a: "ok" | "refused") {
    setBusy(true);
    try {
      await post(`/api/extra-work/${entry.id}/ok`, { answer: a, note: reply });
      toast.success(a === "ok" ? "Told them to go ahead" : "Told them not to go ahead");
      router.refresh();
    } catch (e) {
      toast.error(userMessage(e, "Couldn't save the answer."));
    } finally {
      setBusy(false);
    }
  }

  async function decide() {
    if (!outcome) return;
    if (outcome === "absorb" && !reason.trim()) return toast.error("Say why this isn't being charged.");
    if (outcome === "charge" && !(Number(amount) > 0)) return toast.error("Enter the amount to charge.");
    if ((outcome === "charge" || outcome === "variation") && !note.trim()) return toast.error("Describe the work.");
    const sure = await confirmDialog({
      title: `${EXTRA_WORK_OUTCOME_LABEL[outcome]} this extra work?`,
      message:
        outcome === "charge"
          ? `$${Number(amount).toFixed(2)} ex GST goes on the job's draft invoice. This can't be undone here.`
          : "This can't be undone here.",
      confirmLabel: EXTRA_WORK_OUTCOME_LABEL[outcome],
    });
    if (!sure) return;
    setBusy(true);
    try {
      const res = await post(`/api/extra-work/${entry.id}/decide`, {
        outcome,
        note: outcome === "absorb" ? reason : note,
        amount: outcome === "charge" ? amount : null,
        estimate: outcome === "variation" && estimate.trim() ? estimate : null,
      });
      if (typeof res.warning === "string" && res.warning) toast.warning(res.warning);
      else if (outcome === "charge") toast.success(res.invoiceCreated ? "Charged — a new draft invoice was made" : "Charged — added to the job's draft invoice");
      else if (outcome === "variation") toast.success("Variation made — record the client's written approval on the job's Variations tab");
      else toast.success(`Saved as ${EXTRA_WORK_OUTCOME_LABEL[outcome]}`);
      router.refresh();
    } catch (e) {
      toast.error(userMessage(e, "Couldn't save the decision."));
    } finally {
      setBusy(false);
    }
  }

  const statusLabel = okRequest ? "Wants an OK before starting" : entry.status === "still_open" ? "Sent — still open" : "Sent";
  return (
    <Card className={okRequest ? "border-red-300 ring-1 ring-red-200" : item.overdue ? "border-amber-300 ring-1 ring-amber-200" : undefined}>
      <CardContent className="pt-4 pb-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {job ? (
              <Link href={`/dashboard/jobs/${job.id}`} className="font-semibold text-foreground hover:underline">
                #{job.job_number} {job.title}
              </Link>
            ) : (
              <span className="font-semibold text-foreground">Job</span>
            )}
            {job?.customer && <p className="text-xs text-muted-foreground">{job.customer}</p>}
            <p className="text-xs text-muted-foreground mt-0.5">
              {item.raisedBy ?? "The crew"} · {formatDateTime(entry.sent_at ?? entry.ok_requested_at ?? entry.created_at)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${okRequest ? "bg-red-100 text-red-800" : "bg-violet-100 text-violet-800"}`}>{statusLabel}</span>
            {item.overdue && (
              <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">
                <AlertTriangle className="w-3 h-3" /> Waiting over a working day
              </span>
            )}
          </div>
        </div>

        {entry.note && <p className="text-sm text-foreground whitespace-pre-wrap">{entry.note}</p>}
        {entry.status === "still_open" && entry.open_reason && (
          <p className="text-xs text-amber-800">Still open: {entry.open_reason}</p>
        )}

        {item.photos.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {item.photos.map((p) => (
              <a
                key={p.id}
                href={p.url ?? undefined}
                target="_blank"
                rel="noreferrer"
                className="relative block h-24 w-24 overflow-hidden rounded-md border bg-muted"
                aria-label={`${p.type} photo`}
              >
                {p.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={`${p.type} photo`} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <ImageIcon className="m-auto mt-8 h-6 w-6 text-muted-foreground" />
                )}
                <span className="absolute bottom-0 left-0 right-0 bg-black/60 px-1 text-center text-[11px] capitalize text-white">{p.type}</span>
              </a>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="w-3.5 h-3.5" /> {hoursText(item.hours, item.running)}
          </span>
          {item.materials.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <Package className="w-3.5 h-3.5" />
              {item.materials.map((m, i) => (
                <span key={m.id}>
                  {i > 0 ? ", " : ""}
                  {m.docketUrl ? (
                    <a href={m.docketUrl} target="_blank" rel="noreferrer" className="underline">
                      {m.name}
                    </a>
                  ) : (
                    m.name
                  )}
                  {m.quantity != null ? ` ${m.quantity}${m.unit ? ` ${m.unit}` : ""}` : ""}
                </span>
              ))}
            </span>
          )}
        </div>

        {okRequest ? (
          <div className="border-t pt-3 space-y-2">
            <Label htmlFor={`reply-${entry.id}`} className="text-xs">Reply (optional)</Label>
            <Input id={`reply-${entry.id}`} value={reply} maxLength={500} onChange={(e) => setReply(e.target.value)} placeholder="e.g. OK, keep it under 2 hours" />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void answer("ok")} className="bg-green-600 hover:bg-green-700">
                OK — go ahead
              </Button>
              <Button disabled={busy} variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => void answer("refused")}>
                Don&apos;t go ahead
              </Button>
            </div>
          </div>
        ) : (
          <div className="border-t pt-3 space-y-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Decision">
              {EXTRA_WORK_OUTCOMES.map((o) => (
                <Button key={o} size="sm" variant={outcome === o ? "default" : "outline"} onClick={() => setOutcome(o)} aria-pressed={outcome === o}>
                  {EXTRA_WORK_OUTCOME_LABEL[o]}
                </Button>
              ))}
            </div>
            {outcome && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{OUTCOME_HELP[outcome]}</p>
                {outcome === "charge" && (
                  <div className="space-y-1 max-w-48">
                    <Label htmlFor={`amt-${entry.id}`} className="text-xs">Amount ($ ex GST)</Label>
                    <Input id={`amt-${entry.id}`} type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                )}
                {outcome === "variation" && (
                  <div className="space-y-1 max-w-48">
                    <Label htmlFor={`est-${entry.id}`} className="text-xs">Estimated cost ($ ex GST, optional)</Label>
                    <Input id={`est-${entry.id}`} type="number" step="0.01" min="0" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
                  </div>
                )}
                <div className="space-y-1">
                  <Label htmlFor={`note-${entry.id}`} className="text-xs">
                    {outcome === "absorb" ? "Why isn't it charged?" : outcome === "rework" ? "What went wrong (optional)" : "Description (printed on the invoice / variation)"}
                  </Label>
                  <Textarea id={`note-${entry.id}`} rows={2} maxLength={2000} value={outcome === "absorb" ? reason : note} onChange={(e) => (outcome === "absorb" ? setReason : setNote)(e.target.value)} />
                </div>
                <Button disabled={busy} onClick={() => void decide()}>
                  {busy ? "Saving…" : `Save as ${EXTRA_WORK_OUTCOME_LABEL[outcome]}`}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
