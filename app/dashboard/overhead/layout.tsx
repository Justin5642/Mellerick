import { getViewer } from "@/lib/auth/viewer";
import { OverheadTabs } from "@/components/overhead/overhead-tabs";

// Overhead calculator (Justin, 18 Dec 2026 — "Overhead calculator build
// spec"): a loaded cost per productive hour for every employee, built from
// itemised overhead and each person's wage build-up. Admin only — it is
// built from wages. Each page checks again, and RLS (0014, and 0142 — a
// draft, not applied yet) refuses everyone else the rows anyway.

export default async function OverheadLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") {
    return <div className="p-6 text-sm text-slate-500">The overhead calculator is for admins only.</div>;
  }
  return (
    <div className="p-6 space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Overhead &amp; loaded cost</h1>
        <p className="text-slate-500 text-sm mt-0.5">
          What every productive hour has to earn to break even: wage cost per productive hour plus the company overhead
          rate.
        </p>
      </div>
      <OverheadTabs />
      {children}
    </div>
  );
}
