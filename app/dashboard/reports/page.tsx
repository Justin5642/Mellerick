export const dynamic = "force-dynamic";

import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { balanceOf } from "@/lib/invoice-payments";
import { ReportsDashboard } from "@/components/reports/reports-dashboard";
import { computeLoadedCost } from "@/lib/staff-cost";
import { computeEquipmentCost } from "@/lib/equipment-cost";
import { costPerHourOf } from "@/lib/fleet-costs";
import { attachEffectiveRates } from "@/lib/fleet-rates";
import { businessDateParts, dateKeyInBusinessTZ, formatDate, shiftDateKey } from "@/lib/date";
import { summariseStaffAttendance } from "@/lib/staff-attendance-report";
import { fetchAllRows } from "@/lib/fetch-all-rows";

// What computeEquipmentCost / computeLoadedCost read, plus the keys the page
// joins on — not "*", which carried every other column of both tables.
const EQUIPMENT_COST_COLUMNS =
  "id, name, assigned_to, purchase_date, created_at, purchase_cost, estimated_life_years, insurance_annual, maintenance_annual, " +
  "registration_annual, other_annual_costs, fuel_cost_per_hour, target_hours_per_year";
const STAFF_COST_COLUMNS =
  "staff_id, hourly_rate, super_rate, workers_comp_rate, leave_loading_rate, annual_fixed_oncosts, target_hours_per_week";

function monthKey(date: string) {
  const { year, month } = businessDateParts(date);
  return `${year}-${String(month).padStart(2, "0")}`;
}

function monthLabel(key: string) {
  const [year, month] = key.split("-").map(Number);
  return formatDate(new Date(year, month - 1, 1), { month: "short", year: "2-digit" });
}

export default async function ReportsPage() {
  const supabase = await createClient();

  // PAGED, not unranged. PostgREST caps an unranged select at 1000 rows and
  // returns no error and no flag — verified against production:
  // `GET /rest/v1/job_photos?select=id` gives 1000 rows, content-range 0-999/*.
  // Every select on this page used to be unranged, so once a table crossed the
  // cap the revenue chart, outstanding total, top customers and utilisation
  // would all start computing from a truncated set and present it as
  // authoritative. `jobs` measured 827 of 1000 when this was written: correct
  // today, silently wrong soon, with no deploy to blame.
  //
  // Aggregating in SQL is the right end state — pagination is the wrong tool
  // for a sum — but that needs a migration, handed over rather than applied
  // here. See lib/fetch-all-rows.ts.
  // The equipment cutoff is computed up here so equipment_usage_log can join
  // this batch and be covered by the same failure check. It holds one row per
  // equipment use across the whole fleet for twelve months — the fastest-
  // growing table this page reads, and one of the two selects the first paging
  // pass left behind.
  const equipmentTwelveMonthsAgo = new Date();
  equipmentTwelveMonthsAgo.setFullYear(equipmentTwelveMonthsAgo.getFullYear() - 1);
  const equipmentCutoffDate = equipmentTwelveMonthsAgo.toISOString().slice(0, 10);

  // Every read selects only the columns the sums below read, and is ordered by
  // a unique key: range() paging over an unordered select has no stable row
  // order between requests, so a page boundary could skip or repeat a row and
  // the "complete" total would not be. Each read is a factory because pages
  // are now fetched together (lib/fetch-all-rows.ts).
  const viewerPromise = getViewer();

  // Staff cost/efficiency data is payroll-sensitive (wage, super, sick
  // leave), so it's only fetched and passed down at all when the viewer is
  // an admin -- everyone else gets `staffEfficiency: null` and the
  // dashboard component simply doesn't render that section. It needs only
  // the viewer's role, so it starts as soon as that is known instead of
  // waiting for the batch below.
  const twelveMonthsAgo = new Date();
  twelveMonthsAgo.setFullYear(twelveMonthsAgo.getFullYear() - 1);
  const cutoffIso = twelveMonthsAgo.toISOString();
  const cutoffDate = twelveMonthsAgo.toISOString().slice(0, 10);
  const adminReadsPromise = viewerPromise.then((viewer) => {
    if (!viewer?.user || viewer.profile?.role !== "admin") return null;
    // time_entries is the one here that grows without bound — twelve months of
    // work entries across the whole team — so it is the first of these to cross
    // the 1000-row cap and start under-reporting utilisation.
    return Promise.all([
      fetchAllRows((c) => supabase.from("staff_cost_profiles").select(STAFF_COST_COLUMNS, c).order("staff_id")),
      // Unpaid leave (0141 — a draft, not applied yet; from Xero) is on the schedule but isn't paid hours.
      // Before 0141 there is no column: read without it (no unpaid rows exist then).
      fetchAllRows((c) => supabase.from("staff_leave").select("staff_id, leave_type, hours, unpaid", c).gte("start_date", cutoffDate).order("id")).then(
        (r) =>
          !r.ok && (r.code === "42703" || r.code === "PGRST204")
            ? fetchAllRows((c) => supabase.from("staff_leave").select("staff_id, leave_type, hours", c).gte("start_date", cutoffDate).order("id"))
            : r
      ),
      fetchAllRows((c) =>
        supabase.from("time_entries").select("staff_id, hours", c).eq("entry_type", "work").gte("clock_in", cutoffIso).not("hours", "is", null).order("id")
      ),
    ]);
  });

  const bookingsFromIso = new Date(Date.now() - 31 * 86_400_000).toISOString();
  const [invoicesResult, quotesResult, jobsResult, profilesResult, equipmentResult, equipmentUsageResult, viewer, adminReads, bookingsResult] = await Promise.all([
    fetchAllRows((c) => supabase.from("invoices").select("total, amount_paid, status, created_at, customer_id, customers(name)", c).order("id")),
    fetchAllRows((c) => supabase.from("quotes").select("total, status", c).order("id")),
    fetchAllRows((c) => supabase.from("jobs").select("id, status", c).order("id")),
    fetchAllRows((c) => supabase.from("profiles").select("id, full_name", c).eq("is_active", true).order("id")),
    fetchAllRows((c) => supabase.from("equipment").select(EQUIPMENT_COST_COLUMNS, c).eq("is_active", true).order("id")),
    fetchAllRows((c) =>
      supabase
        .from("equipment_usage_log")
        .select("equipment_id, hours", c)
        .gte("usage_date", equipmentCutoffDate)
        .order("id")
    ),
    viewerPromise,
    adminReadsPromise,
    fetchAllRows<{ job_id: string; staff_id: string | null; starts_at: string; ends_at: string | null; daily: boolean }>((c) =>
      supabase
        .from("job_bookings")
        .select("id, job_id, staff_id, starts_at, ends_at, daily", c)
        .lt("starts_at", new Date(Date.now() + 86_400_000).toISOString())
        .or(`ends_at.is.null,ends_at.gte.${bookingsFromIso}`)
        .order("id") as never
    ),
  ]);
  // The per-person card only: a failed read shows an empty card, never a wrong page.
  const bookingsData = bookingsResult.ok ? bookingsResult.rows : [];

  // A report that cannot read all its rows must say so rather than render a
  // confident wrong number. This is the whole point of the change: the failure
  // was never that the data was capped, it was that nothing said it had been.
  const readFailure = [invoicesResult, quotesResult, jobsResult, profilesResult, equipmentResult, equipmentUsageResult].find((r) => !r.ok);
  if (readFailure && !readFailure.ok) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold text-slate-900">Reports</h1>
        <p className="mt-4 text-sm text-red-600">
          These figures could not be calculated from complete data, so they are not shown:{" "}
          {readFailure.error}
        </p>
      </div>
    );
  }

  const invoices = invoicesResult.ok ? invoicesResult.rows : [];
  const quotes = quotesResult.ok ? quotesResult.rows : [];
  const jobs = jobsResult.ok ? jobsResult.rows : [];
  const profiles = profilesResult.ok ? profilesResult.rows : [];
  // Each item's actual cost rate from logged Fleet costs (lib/fleet-costs.ts),
  // so the reports cost plant the same way job costing does.
  const equipmentList = equipmentResult.ok ? await attachEffectiveRates(supabase as any, equipmentResult.rows as any[]) : [];
  const equipmentUsage = equipmentUsageResult.ok ? equipmentUsageResult.rows : [];

  // Same test the admin reads above started on.
  let isAdmin = false;
  const user = viewer?.user;
  if (user) {
    const viewerProfile = viewer?.profile;
    isAdmin = viewerProfile?.role === "admin";
  }

  // Read up-front (not payroll-sensitive, same as the Fleet page) so it can
  // feed both the equipment utilization section below and each technician's
  // loaded hourly rate in staffEfficiency -- a vehicle assigned to someone
  // folds its $/hour cost into their true cost rate.
  const vehicleCostPerHourByStaff = new Map<string, number>();
  (equipmentList ?? []).forEach((eq: any) => {
    if (!eq.assigned_to) return;
    const costPerHour = costPerHourOf(eq);
    vehicleCostPerHourByStaff.set(eq.assigned_to, (vehicleCostPerHourByStaff.get(eq.assigned_to) ?? 0) + costPerHour);
  });

  let staffEfficiency: {
    name: string;
    loadedHourlyRate: number;
    workedHours: number;
    sickHours: number;
    leaveHours: number;
    utilizationPct: number | null;
    trueCostPerWorkedHour: number | null;
  }[] = [];

  if (isAdmin && adminReads) {
    const [costProfilesResult, leaveResult, workResult] = adminReads;

    const costProfiles = costProfilesResult.ok ? costProfilesResult.rows : null;
    const leaveEntries = leaveResult.ok ? leaveResult.rows : null;
    // Utilisation divides by hours worked, so a truncated set inflates every
    // percentage. Null it rather than show a flattering wrong figure.
    const workEntries = workResult.ok ? workResult.rows : null;

    const profileNameMap = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name]));

    const workedByStaff = new Map<string, number>();
    (workEntries ?? []).forEach((e: any) => {
      workedByStaff.set(e.staff_id, (workedByStaff.get(e.staff_id) ?? 0) + Number(e.hours ?? 0));
    });

    const sickByStaff = new Map<string, number>();
    const leaveByStaff = new Map<string, number>();
    (leaveEntries ?? []).forEach((l: any) => {
      if (l.unpaid) return;
      const hours = Number(l.hours ?? 0);
      leaveByStaff.set(l.staff_id, (leaveByStaff.get(l.staff_id) ?? 0) + hours);
      if (l.leave_type === "sick") {
        sickByStaff.set(l.staff_id, (sickByStaff.get(l.staff_id) ?? 0) + hours);
      }
    });

    staffEfficiency = (costProfiles ?? [])
      .map((cp: any) => {
        const vehicle_cost_per_hour = vehicleCostPerHourByStaff.get(cp.staff_id) ?? 0;
        const { annualLoadedCost, loadedHourlyRate } = computeLoadedCost({ ...cp, vehicle_cost_per_hour });
        const workedHours = workedByStaff.get(cp.staff_id) ?? 0;
        const leaveHours = leaveByStaff.get(cp.staff_id) ?? 0;
        const sickHours = sickByStaff.get(cp.staff_id) ?? 0;
        const paidHours = workedHours + leaveHours;
        return {
          name: profileNameMap.get(cp.staff_id) ?? "Unknown",
          loadedHourlyRate,
          workedHours,
          sickHours,
          leaveHours,
          utilizationPct: paidHours > 0 ? (workedHours / paidHours) * 100 : null,
          trueCostPerWorkedHour: workedHours > 0 ? annualLoadedCost / workedHours : null,
        };
      })
      .sort((a, b) => (b.trueCostPerWorkedHour ?? 0) - (a.trueCostPerWorkedHour ?? 0));
  }

  // Equipment cost/utilization -- not payroll-sensitive (equipment table is
  // readable by any authenticated user, same as the Fleet page), so this
  // runs for everyone, not just admins. Same "true cost per hour actually
  // used" idea as staff efficiency above: fixed costs (depreciation,
  // insurance, maintenance, rego) are incurred whether or not the item gets
  // used, so low utilization drives the true $/hr well above the budgeted
  // rate -- the signal for "hire it instead of owning it." A truncated usage
  // log divides that fixed cost by too-few hours, so the number the decision
  // rests on comes out too HIGH: both reads are paged above.
  const hoursByEquipment = new Map<string, number>();
  (equipmentUsage ?? []).forEach((u: any) => {
    hoursByEquipment.set(u.equipment_id, (hoursByEquipment.get(u.equipment_id) ?? 0) + Number(u.hours ?? 0));
  });

  const equipmentUtilization = (equipmentList ?? [])
    .map((eq: any) => {
      const { costPerHour, annualFixedCost, annualTotalCost } = computeEquipmentCost(eq);
      const hoursUsed = hoursByEquipment.get(eq.id) ?? 0;
      const targetHours = Number(eq.target_hours_per_year ?? 0);
      return {
        name: eq.name,
        hoursUsed,
        budgetedCostPerHour: costPerHour,
        annualTotalCost,
        utilizationPct: targetHours > 0 ? (hoursUsed / targetHours) * 100 : null,
        // From logged expenses when Fleet has enough data (lib/fleet-costs.ts);
        // otherwise the estimated fixed cost spread over the hours used.
        trueCostPerHourUsed:
          eq.effective_rate?.source === "actual"
            ? eq.effective_rate.actual.costPerHour
            : hoursUsed > 0 ? annualFixedCost / hoursUsed + Number(eq.fuel_cost_per_hour ?? 0) : null,
      };
    })
    .sort((a, b) => (b.trueCostPerHourUsed ?? 0) - (a.trueCostPerHourUsed ?? 0));

  const invoicesData = invoices ?? [];
  const quotesData = quotes ?? [];
  const jobsData = jobs ?? [];
  const profilesData = profiles ?? [];

  // ---- Revenue by month (last 6 months), paid vs outstanding ----
  const { year: nowYear, month: nowMonth } = businessDateParts();
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(nowYear, nowMonth - 1 - i, 1);
    monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const revenueByMonth = monthKeys.map((key) => {
    const monthInvoices = invoicesData.filter((inv: any) => monthKey(inv.created_at) === key);
    const paid = monthInvoices.filter((inv: any) => inv.status === "paid").reduce((s: number, i: any) => s + Number(i.total), 0);
    // What is still owing (part-payments taken off), as on the Invoices page.
    const outstanding = monthInvoices
      .filter((inv: any) => inv.status === "sent" || inv.status === "overdue")
      .reduce((s: number, i: any) => s + balanceOf(i), 0);
    return { month: monthLabel(key), paid, outstanding };
  });

  const totalRevenuePaid = invoicesData.filter((i: any) => i.status === "paid").reduce((s: number, i: any) => s + Number(i.total), 0);
  const totalOutstanding = invoicesData
    .filter((i: any) => i.status === "sent" || i.status === "overdue")
    .reduce((s: number, i: any) => s + balanceOf(i), 0);
  const totalOverdue = invoicesData.filter((i: any) => i.status === "overdue").reduce((s: number, i: any) => s + balanceOf(i), 0);

  // ---- Quote conversion ----
  const quoteStatusCounts: Record<string, number> = { draft: 0, sent: 0, accepted: 0, declined: 0, expired: 0 };
  quotesData.forEach((q: any) => {
    quoteStatusCounts[q.status] = (quoteStatusCounts[q.status] ?? 0) + 1;
  });
  const respondedQuotes = quoteStatusCounts.accepted + quoteStatusCounts.declined;
  const winRate = respondedQuotes > 0 ? (quoteStatusCounts.accepted / respondedQuotes) * 100 : 0;
  const acceptedValue = quotesData.filter((q: any) => q.status === "accepted").reduce((s: number, q: any) => s + Number(q.total), 0);

  // ---- Job stats ----
  const jobStatusCounts: Record<string, number> = {
    pending: 0, scheduled: 0, in_progress: 0, completed: 0, cancelled: 0, on_hold: 0,
  };
  jobsData.forEach((j: any) => {
    jobStatusCounts[j.status] = (jobStatusCounts[j.status] ?? 0) + 1;
  });

  // Jobs per person from the SCHEDULE (job_bookings, 0079), last 30 days —
  // jobs.assigned_to is only the crew's primary, so it under-counted anyone
  // who is second on a crew (Justin, 2 Dec 2026). Full report:
  // Reports → Staff attendance (lib/staff-attendance-report.ts).
  const profileMap = new Map(profilesData.map((p: any) => [p.id, p.full_name]));
  const jobsByStaff = summariseStaffAttendance({
    bookings: bookingsData,
    jobStatus: new Map(jobsData.map((j: any) => [j.id, j.status])),
    entries: [],
    sites: new Map(),
    staffNames: profileMap as Map<string, string>,
    fromKey: shiftDateKey(dateKeyInBusinessTZ(new Date()), -30),
    todayKey: dateKeyInBusinessTZ(new Date()),
    now: new Date(),
  })
    .filter((r) => r.jobsBooked > 0)
    .map((r) => ({ name: r.name, total: r.jobsBooked, completed: r.jobsCompleted }));

  // ---- Top customers by spend ----
  const customerSpend = new Map<string, { name: string; total: number }>();
  invoicesData.forEach((inv: any) => {
    if (inv.status === "cancelled") return;
    const name = inv.customers?.name ?? "Unknown";
    const entry = customerSpend.get(inv.customer_id) ?? { name, total: 0 };
    entry.total += Number(inv.total);
    customerSpend.set(inv.customer_id, entry);
  });
  const topCustomers = Array.from(customerSpend.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  return (
    <ReportsDashboard
      revenueByMonth={revenueByMonth}
      totalRevenuePaid={totalRevenuePaid}
      totalOutstanding={totalOutstanding}
      totalOverdue={totalOverdue}
      quoteStatusCounts={quoteStatusCounts}
      winRate={winRate}
      acceptedValue={acceptedValue}
      jobStatusCounts={jobStatusCounts}
      jobsByStaff={jobsByStaff}
      topCustomers={topCustomers}
      totalJobs={jobsData.length}
      totalQuotes={quotesData.length}
      staffEfficiency={isAdmin ? staffEfficiency : null}
      equipmentUtilization={equipmentUtilization}
      showJobMargins={isAdmin}
    />
  );
}
