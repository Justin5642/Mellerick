"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Send, RotateCw } from "lucide-react";
import { userMessage } from "@/lib/user-message";
import { confirmDialog, confirmFromText } from "@/components/ui/confirm-dialog";

// Send / Resend a backflow test report to the water authority (UX audit, Dec
// 2026). "Test saved, but submission failed — retry from the device page" used
// to point at a page with no retry. This calls the existing submit route:
// a test not yet submitted is sent; an already-submitted one is re-sent with
// `force` (office/admin only — the route refuses anyone else).
export function SubmitTestButton({ testId, submitted }: { testId: string; submitted: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function send() {
    if (submitted && !(await confirmDialog(confirmFromText("Re-send this report to the water authority? They will get it a second time.", { destructive: true })))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/backflow/tests/${testId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submitted ? { force: true } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "The report couldn't be sent. Try again.");
      toast.success(data.sentTo ? `Report emailed to ${data.sentTo}` : "Report sent");
      router.refresh();
    } catch (err) {
      toast.error(userMessage(err, "The report couldn't be sent. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" size="sm" variant={submitted ? "ghost" : "outline"} className="mt-1 h-8 gap-1.5 text-xs" disabled={busy} onClick={() => void send()}>
      {submitted ? <RotateCw className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
      {busy ? "Sending…" : submitted ? "Resend" : "Send to water authority"}
    </Button>
  );
}
