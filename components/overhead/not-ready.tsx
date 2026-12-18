import type { CostModelResult } from "@/lib/overhead-data";

/** What a screen shows when the cost model can't be built. */
export function CostModelUnavailable({ result }: { result: Exclude<CostModelResult, { ready: true }> }) {
  if (result.reason === "not_applied") {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        The overhead calculator isn&apos;t switched on yet. Its database change (migration 0142, a draft, not applied
        yet) needs applying first.
      </div>
    );
  }
  return <p className="text-sm text-red-600">Couldn&apos;t load the cost figures. Refresh to try again.</p>;
}

export function EstimateBadge({ title }: { title?: string }) {
  return (
    <span
      className="ml-1 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800"
      title={title ?? "Fewer than 12 months of timesheets: productive hours use the default billable ratio from Settings."}
    >
      Estimate
    </span>
  );
}
