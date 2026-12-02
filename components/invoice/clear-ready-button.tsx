"use client";

// "Already invoiced" on a Ready to Invoice row (Justin, 2 Dec 2026): some jobs
// were invoiced outside the app (in Xero / Simpro) but still sit in the
// queue. Clears jobs.ready_to_invoice as the signed-in user — 0074 lets only
// office/admin clear it. Unbilled variations on the job are not touched.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { userMessage } from "@/lib/user-message";
import { clearReadyMessage } from "@/lib/ready-to-invoice";

export function ClearReadyButton({ jobId, jobNumber, variationsCount }: { jobId: string; jobNumber: number | string; variationsCount: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function clear() {
    const ok = await confirmDialog({
      title: `Mark #${jobNumber} as already invoiced?`,
      message: clearReadyMessage(variationsCount),
      confirmLabel: "Mark as invoiced",
    });
    if (!ok) return;
    setBusy(true);
    const { error } = await createClient().from("jobs").update({ ready_to_invoice: false }).eq("id", jobId);
    setBusy(false);
    if (error) {
      toast.error(userMessage(error, "Couldn't take the job off the list."));
      return;
    }
    toast.success(`#${jobNumber} taken off Ready to Invoice`);
    router.refresh();
  }

  return (
    <Button size="sm" variant="outline" className="gap-1.5 h-9 text-sm" onClick={clear} disabled={busy}>
      <CheckCheck className="w-3.5 h-3.5" />
      {busy ? "Saving…" : "Already invoiced"}
    </Button>
  );
}
