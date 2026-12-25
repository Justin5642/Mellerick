export const dynamic = "force-dynamic";

import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadExtraWorkQueue } from "@/lib/extra-work-office";
import { ExtraWorkQueue } from "@/components/extra-work/extra-work-queue";

// Approvals → Extra work (0144, a draft). Everything the crew recorded that
// the office hasn't decided yet: "OK first" requests on top, then anything
// waiting more than one working day (highlighted), then oldest first
// (queueOrder, lib/extra-work.ts). Office/admin only — the decisions carry
// amounts. Read on the server as the caller (RLS).

export default async function ExtraWorkPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  const role = viewer.profile?.role;
  if (role !== "office" && role !== "admin") {
    return <div className="p-6 text-sm text-muted-foreground">Extra work is decided by the office.</div>;
  }
  const supabase = await createClient();
  const queue = await loadExtraWorkQueue(supabase as never);

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <Link href="/dashboard/approvals" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> Approvals
      </Link>
      <div>
        <h1 className="text-2xl font-bold text-foreground">Extra work</h1>
        <p className="text-sm text-muted-foreground mt-1">
          What the crew did that wasn&apos;t what they were sent to do. Decide each one: Charge, Variation, Warranty / rework or Absorb.
        </p>
      </div>
      {!queue.ready ? (
        <p className="text-sm text-muted-foreground">Extra work arrives with the 0144 database update, which hasn&apos;t been applied yet.</p>
      ) : (
        <>
          {queue.error && <p className="text-sm text-amber-700">{queue.error}</p>}
          <ExtraWorkQueue items={queue.items} />
          <p className="text-xs text-muted-foreground">
            <Link href="/dashboard/reports/extra-work" className="underline">Extra work report</Link> — what was charged, absorbed and reworked, month by month.
          </p>
        </>
      )}
    </div>
  );
}
