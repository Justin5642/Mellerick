export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Droplets, Plus, MapPin, Camera } from "lucide-react";
import { formatDate } from "@/lib/date";
import { computeNextDueDate, getDueStatus, getDeviceTypeLabel, getWaterAuthorityLabel, DUE_STATUS_LABELS, DueStatus } from "@/lib/backflow";

const STATUS_STYLES: Record<DueStatus, string> = {
  overdue: "bg-red-100 text-red-700 border-red-200",
  due_soon: "bg-amber-100 text-amber-700 border-amber-200",
  ok: "bg-green-100 text-green-700 border-green-200",
  no_test: "bg-slate-100 text-slate-600 border-slate-200",
};

const STATUS_ORDER: Record<DueStatus, number> = { overdue: 0, due_soon: 1, no_test: 2, ok: 3 };

export default async function BackflowDevicesPage() {
  const supabase = await createClient();

  // Due status only needs each device's most recent PASS, so — as on the
  // dashboard home — the embed is filtered and limited to that one row in the
  // database rather than shipping every test ever recorded and sorting here.
  // Not an inner join: a device with no pass still comes back (empty array)
  // and stays "no_test", as before. Only the columns a row renders.
  // The device's own address (0136, a draft until applied) — retried without it on a database that
  // doesn't have the columns yet.
  const BASE = "id, device_type, water_authority, serial_number, test_frequency_months, customers(name), sites(suburb), backflow_tests(test_date)";
  const read = (cols: string) =>
    supabase
      .from("backflow_devices")
      .select(cols)
      .eq("is_active", true)
      .eq("backflow_tests.result", "pass")
      .order("created_at", { ascending: false })
      .order("test_date", { referencedTable: "backflow_tests", ascending: false })
      .limit(1, { referencedTable: "backflow_tests" });
  const first = await read(`${BASE}, address_line1, suburb`);
  const devices = first.error?.code === "42703" ? (await read(BASE)).data : first.data;

  const rows = (devices ?? []).map((device: any) => {
    const lastPass = (device.backflow_tests ?? [])[0];
    const nextDueDate = computeNextDueDate(lastPass?.test_date, Number(device.test_frequency_months));
    const status = getDueStatus(nextDueDate);
    return { device, lastPass, nextDueDate, status };
  });

  rows.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.nextDueDate?.getTime() ?? 0) - (b.nextDueDate?.getTime() ?? 0));

  const overdueCount = rows.filter((r) => r.status === "overdue").length;
  const dueSoonCount = rows.filter((r) => r.status === "due_soon").length;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Droplets className="w-6 h-6 text-blue-600" />
            Backflow Testing
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            {rows.length} device{rows.length !== 1 ? "s" : ""} registered
            {overdueCount > 0 && <span className="text-red-600 font-medium"> · {overdueCount} overdue</span>}
            {dueSoonCount > 0 && <span className="text-amber-600 font-medium"> · {dueSoonCount} due soon</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard/backflow/new">
            <Button variant="outline" className="gap-2"><Plus className="w-4 h-4" />Add Device</Button>
          </Link>
          <Link href="/dashboard/backflow/report">
            <Button className="gap-2"><Camera className="w-4 h-4" />Log test report</Button>
          </Link>
        </div>
      </div>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-slate-400">
            <Droplets className="w-12 h-12 mb-3 opacity-40" />
            <p className="text-sm font-medium">No backflow devices registered yet</p>
            <p className="text-xs mt-1">Log a test report from its photo to start tracking test due dates</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map(({ device, nextDueDate, status }) => (
            <Link prefetch={false} key={device.id} href={`/dashboard/backflow/${device.id}`}>
              <Card className="hover:shadow-md transition-shadow cursor-pointer">
                <CardContent className="flex items-center justify-between gap-4 py-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-slate-900">{device.customers?.name ?? device.address_line1 ?? "Unknown customer"}</p>
                      <Badge variant="outline" className="text-xs font-normal">{getDeviceTypeLabel(device.device_type)}</Badge>
                    </div>
                    <div className="flex items-center gap-3 mt-1 flex-wrap text-xs text-slate-500">
                      {(device.suburb ?? device.sites?.suburb) && (
                        <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{device.suburb ?? device.sites?.suburb}</span>
                      )}
                      <span>{getWaterAuthorityLabel(device.water_authority)}</span>
                      {device.serial_number && <span>S/N {device.serial_number}</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <Badge className={`${STATUS_STYLES[status]} border`}>{DUE_STATUS_LABELS[status]}</Badge>
                    <p className="text-xs text-slate-400 mt-1">
                      {nextDueDate ? `Due ${formatDate(nextDueDate, { day: "numeric", month: "short", year: "numeric" })}` : "No passing test yet"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
