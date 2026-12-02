import { licenceStatus, statusLabel } from "@/lib/staff-licences";
import { cn } from "@/lib/utils";

// Green current, orange expiring within 60 days, red expired, grey no expiry.
const TONES = {
  current: "bg-emerald-50 text-emerald-800 border-emerald-200",
  expiring: "bg-orange-50 text-orange-800 border-orange-200",
  expired: "bg-red-50 text-red-800 border-red-200",
  no_expiry: "bg-slate-100 text-slate-600 border-slate-200",
} as const;

export function LicenceStatusChip({ expiry, todayKey, className }: { expiry: string | null; todayKey: string; className?: string }) {
  const status = licenceStatus(expiry, todayKey);
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[status], className)}>
      {statusLabel(expiry, todayKey)}
    </span>
  );
}
