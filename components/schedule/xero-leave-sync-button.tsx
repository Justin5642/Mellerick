"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { leaveSyncSummary, type LeaveSyncCounts } from "@/lib/xero-leave-sync-summary";

/** Pulls approved leave and RDOs from Xero Payroll onto the schedule (office/admin). */
export function XeroLeaveSyncButton() {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);

  async function sync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/xero/sync-leave", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.error === "string" ? data.error : "Couldn't sync leave from Xero.");
        return;
      }
      const { message, warning } = leaveSyncSummary(data as LeaveSyncCounts);
      toast.success(message);
      if (warning) toast.warning(warning, { duration: 12000 });
      router.refresh();
    } catch {
      toast.error("Couldn't reach the server — check your connection and try again.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Button variant="outline" className="gap-2" onClick={sync} disabled={syncing}>
      <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
      {syncing ? "Syncing leave…" : "Sync leave from Xero"}
    </Button>
  );
}
