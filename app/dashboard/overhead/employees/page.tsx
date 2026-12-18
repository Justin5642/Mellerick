export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { loadCostModel } from "@/lib/overhead-data";
import { CostModelUnavailable } from "@/components/overhead/not-ready";
import { EmployeeCostSheets } from "@/components/overhead/employee-cost-sheets";

// Employee cost sheets (build steps 2 and 3): each person's wage build-up and
// loaded cost per productive hour, productive hours live from timesheets.

export default async function EmployeeCostSheetsPage() {
  const viewer = await getViewer();
  if (viewer?.profile?.role !== "admin") return null;
  const res = await loadCostModel(await createClient());
  if (!res.ready) return <CostModelUnavailable result={res} />;
  return (
    <EmployeeCostSheets
      employees={res.employees}
      sheets={res.model.sheets}
      settings={res.model.settings}
      productiveHours={res.productiveHours}
      timesheetWindow={res.timesheetWindow}
      overheadTotal={res.model.overheadTotal}
      productiveHoursTotal={res.model.productiveHoursTotal}
      companyRate={res.companyRate}
      staffWithoutSheet={res.staffWithoutSheet}
    />
  );
}
