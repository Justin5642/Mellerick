export const dynamic = "force-dynamic";

import { createClient } from "@/lib/supabase/server";
import { getViewer } from "@/lib/auth/viewer";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Plus, MapPin, CheckCircle2, XCircle, Mail, FileDown, Camera, Image as ImageIcon, Phone } from "lucide-react";
import { deviceAddress } from "@/lib/backflow-report";
import { formatDate } from "@/lib/date";
import { DeleteDeviceButton } from "@/components/backflow/delete-device-button";
import { SubmitTestButton } from "@/components/backflow/submit-test-button";
import {
  computeNextDueDate,
  getDueStatus,
  getDeviceTypeLabel,
  getWaterAuthorityLabel,
  DUE_STATUS_LABELS,
  DueStatus,
} from "@/lib/backflow";

const STATUS_STYLES: Record<DueStatus, string> = {
  overdue: "bg-red-100 text-red-700 border-red-200",
  due_soon: "bg-amber-100 text-amber-700 border-amber-200",
  ok: "bg-green-100 text-green-700 border-green-200",
  no_test: "bg-slate-100 text-slate-600 border-slate-200",
};

export default async function BackflowDevicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const viewer = await getViewer();
  const isOffice = viewer?.profile?.role === "admin" || viewer?.profile?.role === "office";

  // Both keyed by the id in the URL, so read together. A missing device still
  // 404s; its tests (none, under the same RLS) are simply unused.
  const [{ data: device }, { data: tests }] = await Promise.all([
    supabase
      .from("backflow_devices")
      .select("*, customers(name), sites(name, address_line1, suburb, state, postcode)")
      .eq("id", id)
      .single(),
    supabase
      .from("backflow_tests")
      .select("*, profiles!backflow_tests_tested_by_fkey(full_name)")
      .eq("device_id", id)
      .order("test_date", { ascending: false }),
  ]);

  if (!device) notFound();

  const lastPass = (tests ?? []).find((t: any) => t.result === "pass");
  const nextDueDate = computeNextDueDate(lastPass?.test_date, Number(device.test_frequency_months));
  const status = getDueStatus(nextDueDate);

  // The device's own address (0136, a draft until applied), else its site's.
  const address = deviceAddress(device) || null;
  const heading = device.customers?.name ?? device.address_line1 ?? address ?? "Unknown customer";

  return (
    <div className="p-6 max-w-3xl space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/dashboard/backflow">
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500">
            <ArrowLeft className="w-4 h-4" /> Back
          </Button>
        </Link>
      </div>

      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{heading}</h1>
          <div className="flex items-center gap-3 mt-1.5 flex-wrap text-sm text-slate-500">
            {address && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{address}</span>}
            <span>{getWaterAuthorityLabel(device.water_authority)}</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Badge className={`${STATUS_STYLES[status]} border`}>{DUE_STATUS_LABELS[status]}</Badge>
          <Link prefetch={false} href={`/dashboard/backflow/report?device=${id}`}>
            <Button className="gap-2"><Camera className="w-4 h-4" />Log test report</Button>
          </Link>
          <Link prefetch={false} href={`/dashboard/backflow/${id}/test/new`}>
            <Button variant="outline" className="gap-2"><Plus className="w-4 h-4" />Enter by hand</Button>
          </Link>
          {/* Office/admin only — the database refuses a technician too (0074). */}
          {isOffice && <DeleteDeviceButton deviceId={id} customerName={device.customers?.name ?? device.address_line1 ?? "this device"} />}
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Device Details</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
          <div><p className="text-xs text-slate-400 uppercase">Device Type</p><p className="mt-0.5">{getDeviceTypeLabel(device.device_type)}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Make / Model</p><p className="mt-0.5">{[device.make, device.model].filter(Boolean).join(" / ") || "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Serial No.</p><p className="mt-0.5">{device.serial_number ?? "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Size</p><p className="mt-0.5">{device.size_mm ? `${device.size_mm} mm` : "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Location</p><p className="mt-0.5">{device.location_description ?? "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Test Frequency</p><p className="mt-0.5">Every {device.test_frequency_months} months</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Next Due</p><p className="mt-0.5">{nextDueDate ? formatDate(nextDueDate, { day: "numeric", month: "short", year: "numeric" }) : "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Water Meter No.</p><p className="mt-0.5">{device.water_meter_number ?? "—"}</p></div>
          <div><p className="text-xs text-slate-400 uppercase">Property No.</p><p className="mt-0.5">{device.water_authority_property_number ?? "—"}</p></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Test History</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {(!tests || tests.length === 0) && <p className="text-sm text-slate-400">No tests logged yet</p>}
          {(tests ?? []).map((t: any) => (
            <div key={t.id} className="flex items-center justify-between gap-4 border rounded-lg px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {t.result === "pass" ? <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" /> : <XCircle className="w-4 h-4 text-red-600 shrink-0" />}
                  <p className="font-medium text-sm text-slate-900">{formatDate(t.test_date, { day: "numeric", month: "short", year: "numeric" })} — {t.test_type.replace(/_/g, " ")}</p>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">Tested by {t.tester_name}{t.profiles?.full_name ? ` (${t.profiles.full_name})` : ""}</p>
                {(t.contact_name || t.contact_phone || t.contact_email) && (
                  <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                    <Phone className="w-3 h-3" />Contact: {[t.contact_name, t.contact_phone, t.contact_email].filter(Boolean).join(" · ")}
                  </p>
                )}
                {t.report_photo_path && (
                  <a href={`/api/backflow/tests/${t.id}/report-photo?open=1`} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1 mt-0.5">
                    <ImageIcon className="w-3 h-3" />Signed report
                  </a>
                )}
              </div>
              <div className="text-right shrink-0">
                {/* Submitted / Not submitted badge, and Send / Resend (UX audit, Dec 2026). The
                    submit route records only a successful send, so an unsent test reads
                    "Not submitted" — a failed send and one never tried look the same. */}
                {t.submitted_to_water_authority_at ? (
                  <Badge variant="outline" className="gap-1 border-green-200 bg-green-50 text-green-700" title={`Submitted to ${getWaterAuthorityLabel(device.water_authority)}${t.submitted_to_email ? ` (${t.submitted_to_email})` : ""}`}>
                    <Mail className="w-3 h-3" />Submitted
                  </Badge>
                ) : (
                  <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-700">Not submitted</Badge>
                )}
                {(isOffice || (!t.submitted_to_water_authority_at && t.tested_by === viewer?.user.id)) && (
                  <div>
                    <SubmitTestButton testId={t.id} submitted={!!t.submitted_to_water_authority_at} />
                  </div>
                )}
                {t.certificate_storage_path && (
                  <a href={`/api/backflow/tests/${t.id}/certificate`} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline flex items-center gap-1 justify-end mt-1">
                    <FileDown className="w-3 h-3" />View PDF
                  </a>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
