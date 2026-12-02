"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Circle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { setJobAssignments, type ScheduleWriteClient } from "@/lib/schedule-dispatch";
import { SETUP_STEP_TEXT, type SetupPlan, type SetupStep } from "@/lib/job-setup-steps";

// "Next steps" after New Job (office/admin; lib/job-setup-steps.ts). One row
// per thing that didn't save: Retry re-runs the call New Job made (the crew's
// set_job_assignments, the bookings' cost centre route); the PO links to the
// Purchase Orders tab, and the cost centre can also be picked in Schedule.

export function JobSetupChecklist({
  jobId,
  plan,
  staff,
  onOpenPoTab,
  onOpenSchedule,
}: {
  jobId: string;
  plan: SetupPlan;
  staff: { id: string; full_name: string }[];
  onOpenPoTab: () => void;
  onOpenSchedule: () => void;
}) {
  const router = useRouter();
  const [done, setDone] = useState<Set<SetupStep>>(new Set());
  const [busy, setBusy] = useState<SetupStep | null>(null);
  const open = plan.steps.filter((s) => !done.has(s));

  // Drop the params once everything is done, so a reload doesn't bring the card back.
  useEffect(() => {
    if (plan.steps.length === 0 || open.length > 0) return;
    const url = new URL(window.location.href);
    for (const k of ["setup", "crew", "cc"]) url.searchParams.delete(k);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [plan.steps.length, open.length]);

  if (plan.steps.length === 0) return null;

  const finish = (s: SetupStep, text: string) => {
    setDone((prev) => new Set(prev).add(s));
    toast.success(text);
    router.refresh();
  };

  async function retry(step: SetupStep) {
    setBusy(step);
    try {
      if (step === "crew") {
        const res = await setJobAssignments(createClient() as unknown as ScheduleWriteClient, jobId, plan.crewIds);
        if (!res.ok) throw new Error("crew");
        finish(step, "Crew added.");
      } else if (step === "cost_centre" && plan.costCentreId) {
        const res = await fetch(`/api/jobs/${jobId}/booking-cost-centre`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ costCentreId: plan.costCentreId, applyToBookings: true }),
        });
        if (!res.ok) throw new Error("cost centre");
        fetch(`/api/jobs/${jobId}/sync-calendar`, { method: "POST" }).catch(() => {});
        finish(step, "Cost centre added to the bookings.");
      }
    } catch {
      toast.error(step === "crew" ? "The crew still couldn't be added. Use Schedule to add them." : "Still couldn't add the cost centre. Pick it in Schedule.");
    } finally {
      setBusy(null);
    }
  }

  const crewNames = plan.crewIds.slice(1).map((id) => staff.find((s) => s.id === id)?.full_name ?? "a technician");

  return (
    <div className="mx-6 mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4" role="region" aria-label="Next steps for this job">
      <p className="text-sm font-semibold text-amber-900">Next steps</p>
      <ul className="mt-2 space-y-2">
        {plan.steps.map((step) => {
          const finished = done.has(step);
          const text = SETUP_STEP_TEXT[step];
          return (
            <li key={step} className="flex flex-wrap items-center gap-2 text-sm">
              {finished ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : <Circle className="h-4 w-4 text-amber-600" />}
              <div className="min-w-0 flex-1">
                <p className={finished ? "text-slate-500 line-through" : "font-medium text-slate-900"}>{text.title}</p>
                {!finished && (
                  <p className="text-xs text-slate-600">
                    {step === "crew" && crewNames.length > 0 ? `${crewNames.join(" and ")} weren't added yet.` : text.detail}
                  </p>
                )}
              </div>
              {!finished && step === "po" && (
                <Button size="sm" variant="outline" onClick={onOpenPoTab}>Open Purchase Orders</Button>
              )}
              {!finished && step !== "po" && (
                <>
                  <Button size="sm" onClick={() => void retry(step)} disabled={busy !== null} className="gap-1">
                    <RotateCw className="h-3.5 w-3.5" /> {busy === step ? "Retrying…" : "Retry"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={onOpenSchedule}>Open Schedule</Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
