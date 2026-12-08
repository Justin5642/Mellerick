"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { PO_NEEDED_LABEL, RETURN_REASON_LABELS, isReturnReason, wantedOnLabel } from "@/lib/return-visit";
import { returnScheduleHref, type OpenReturnRequest } from "@/lib/return-visit-data";
import { userMessage } from "@/lib/user-message";

// "N return visits needed" on the Schedule page (office/admin; 0138, a draft
// until applied). Technicians ask from Finish for today on the phone; the
// office books the return (Schedule opens the job's Schedule dialog on the
// person who asked and the day they wanted), then marks it Booked — or
// Dismisses it. No money.

export function ReturnVisitsPanel({ requests }: { requests: OpenReturnRequest[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  if (requests.length === 0) return null;

  async function setPoReceived(r: OpenReturnRequest, received: boolean) {
    setBusy(r.id);
    try {
      const res = await fetch(`/api/return-requests/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ poReceived: received }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't save that. Try again.");
      toast.success(received ? "PO marked received" : "PO marked not received");
      router.refresh();
    } catch (e) {
      toast.error(userMessage(e, "Couldn't save that. Try again."));
    } finally {
      setBusy(null);
    }
  }

  async function close(r: OpenReturnRequest, status: "booked" | "dismissed") {
    if (status === "dismissed") {
      const ok = await confirmDialog({
        title: "Dismiss this request?",
        message: `#${r.jobNumber ?? ""} comes off the list without a booking.`,
        confirmLabel: "Dismiss",
      });
      if (!ok) return;
    }
    setBusy(r.id);
    try {
      const res = await fetch(`/api/return-requests/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't save that. Try again.");
      toast.success(status === "booked" ? "Marked booked" : "Dismissed");
      router.refresh();
    } catch (e) {
      toast.error(userMessage(e, "Couldn't save that. Try again."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-amber-900">
          <RotateCcw className="h-4 w-4" />
          {requests.length === 1 ? "1 return visit needed" : `${requests.length} return visits needed`}
        </span>
        {open ? <ChevronUp className="h-4 w-4 text-amber-900" /> : <ChevronDown className="h-4 w-4 text-amber-900" />}
      </button>
      {open && (
        <ul className="divide-y divide-amber-200 border-t border-amber-200">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <Link href={`/dashboard/jobs/${r.jobId}`} className="font-medium text-blue-700 hover:underline">
                  #{r.jobNumber ?? "?"} {r.jobTitle ?? ""}
                </Link>
                {r.address && <span className="text-slate-600"> · {r.address}</span>}
                {r.poNeeded && (
                  <div className={`mt-0.5 text-xs font-medium ${r.poReceivedAt ? "text-emerald-700" : "text-red-700"}`}>
                    {r.poReceivedAt ? "✓ Builder's PO received — repair can go ahead" : `${PO_NEEDED_LABEL} — don't book until it's in`}
                  </div>
                )}
                <div className="text-slate-800">
                  <span className="font-medium">{isReturnReason(r.reason) ? RETURN_REASON_LABELS[r.reason] : "Return visit"}</span>
                  {" · "}
                  {wantedOnLabel(r.wantedOn)}
                  {r.note && <span className="text-slate-600"> — {r.note}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  Asked by {r.requesterName ?? "a technician"}{" "}
                  {new Date(r.createdAt).toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" })}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {r.poNeeded && (
                  <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => setPoReceived(r, !r.poReceivedAt)}>
                    {r.poReceivedAt ? "PO not in" : "PO received"}
                  </Button>
                )}
                <Link href={returnScheduleHref(r)}>
                  <Button size="sm">Schedule</Button>
                </Link>
                <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => close(r, "booked")}>
                  Booked
                </Button>
                <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => close(r, "dismissed")}>
                  Dismiss
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
