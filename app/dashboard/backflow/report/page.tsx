"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Camera, Loader2, AlertTriangle, CheckCircle2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEVICE_TYPES, FAILURE_REASONS, PROTECTION_TYPES, TEST_TYPES, WATER_AUTHORITIES } from "@/lib/backflow";
import {
  REPORT_LABELS,
  REPORT_REQUIRED,
  applyReportRead,
  emptyReportForm,
  fillInSentence,
  reportProblems,
  type ReportField,
  type ReportForm,
  type ReportRead,
} from "@/lib/backflow-report";
import { resizeImageForUpload } from "@/lib/image-resize";
import { userMessage } from "@/lib/user-message";

// Log a backflow test from a photo of the signed report (0136, a draft until applied). The photo is
// the first, required step; the reader fills the form and anything it wasn't
// sure of is amber until someone touches it. Customer, site, property no. and
// fire service meter are optional — the property is its street address.

type Option = { value: string; label: string };
const YES_NO: Option[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];
const RESULTS: Option[] = [
  { value: "pass", label: "Pass" },
  { value: "fail", label: "Fail" },
];

interface LinkedJob {
  id: string;
  job_number: number;
  title: string | null;
}

function LogTestReportInner() {
  const router = useRouter();
  const params = useSearchParams();
  const deviceId = params.get("device");
  const supabase = createClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState<ReportForm>(() => emptyReportForm());
  const formRef = useRef(form);
  formRef.current = form;
  const [unsure, setUnsure] = useState<Set<ReportField>>(new Set());
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testId] = useState(() => crypto.randomUUID());
  const [jobNumber, setJobNumber] = useState("");
  const [job, setJob] = useState<LinkedJob | null>(null);
  const [findingJob, setFindingJob] = useState(false);

  // Logging against a known device: start from what is on file.
  useEffect(() => {
    if (!deviceId) return;
    supabase
      .from("backflow_devices")
      .select("*, sites(address_line1, suburb, postcode)")
      .eq("id", deviceId)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        const d = data as Record<string, any>;
        setForm((prev) => ({
          ...prev,
          water_authority: prev.water_authority || d.water_authority || "",
          address_line1: prev.address_line1 || d.address_line1 || d.sites?.address_line1 || "",
          suburb: prev.suburb || d.suburb || d.sites?.suburb || "",
          postcode: prev.postcode || d.postcode || d.sites?.postcode || "",
          water_meter_number: prev.water_meter_number || d.water_meter_number || "",
          water_authority_property_number: prev.water_authority_property_number || d.water_authority_property_number || "",
          fire_service_meter_number: prev.fire_service_meter_number || d.fire_service_meter_number || "",
          device_type: prev.device_type || d.device_type || "",
          protection_type: prev.protection_type || d.protection_type || "",
          make: prev.make || d.make || "",
          model: prev.model || d.model || "",
          serial_number: prev.serial_number || d.serial_number || "",
          size_mm: prev.size_mm || (d.size_mm != null ? String(d.size_mm) : ""),
          location_description: prev.location_description || d.location_description || "",
        }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function set(field: ReportField, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setUnsure((prev) => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  }

  function markChecked(field: ReportField) {
    setUnsure((prev) => {
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  }

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    let file = picked;
    try {
      file = await resizeImageForUpload(picked);
    } catch {
      // keep the original
    }
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
    setReading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/backflow/reports/read", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? "The photo could not be read just now. Fill the details in by hand.");
      const read = data.read as ReportRead;
      if (!read.is_report) {
        toast.warning("That doesn't look like a backflow test report. Check the photo, or fill the details in by hand.");
        return;
      }
      const applied = applyReportRead(formRef.current, read);
      setForm((prev) => applyReportRead(prev, read).form);
      setUnsure(new Set(applied.unsure));
      if (applied.filled.length === 0) toast.warning("Nothing could be read off the report — fill the details in by hand.");
      else if (applied.unsure.length) toast.success(`Filled ${applied.filled.length} boxes. Check the ${applied.unsure.length} in amber before saving.`);
      else toast.success(`Filled ${applied.filled.length} boxes from the report. Check them before saving.`);
    } catch (err) {
      toast.error(userMessage(err, "The photo could not be read just now. Fill the details in by hand."));
    } finally {
      setReading(false);
    }
  }

  async function findJob() {
    const n = Number(jobNumber.replace(/[^0-9]/g, ""));
    if (!n) return;
    setFindingJob(true);
    try {
      const { data } = await supabase
        .from("jobs")
        .select("id, job_number, title, site_contact_name, site_contact_phone, customers(name, company, phone, mobile, email), sites(address_line1, suburb, postcode)")
        .eq("job_number", n)
        .maybeSingle();
      if (!data) {
        toast.error(`Job #${n} couldn't be found.`);
        setJob(null);
        return;
      }
      const j = data as Record<string, any>;
      setJob({ id: j.id, job_number: j.job_number, title: j.title });
      // Contact details come through from the job — only into empty boxes.
      setForm((prev) => ({
        ...prev,
        contact_name: prev.contact_name || j.site_contact_name || j.customers?.name || "",
        contact_phone: prev.contact_phone || j.site_contact_phone || j.customers?.mobile || j.customers?.phone || "",
        contact_email: prev.contact_email || j.customers?.email || "",
        address_line1: prev.address_line1 || j.sites?.address_line1 || "",
        suburb: prev.suburb || j.sites?.suburb || "",
        postcode: prev.postcode || j.sites?.postcode || "",
      }));
    } finally {
      setFindingJob(false);
    }
  }

  const problems = reportProblems(form);

  async function save() {
    if (!photo) {
      toast.error("Add the photo of the signed test report first.");
      return;
    }
    if (problems.length) {
      toast.error(fillInSentence(problems));
      return;
    }
    setSaving(true);
    try {
      const body = new FormData();
      body.append("file", photo);
      body.append("data", JSON.stringify({ ...form, testId, deviceId, jobId: job?.id ?? null }));
      const res = await fetch("/api/backflow/reports", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? "The test couldn't be saved.");
      toast.success(data.newDevice ? "Test logged and the device added to the register." : "Test logged.");
      router.push(`/dashboard/backflow/${data.deviceId}`);
    } catch (err) {
      toast.error(userMessage(err, "The test couldn't be saved."));
      setSaving(false);
    }
  }

  // Plain functions, not components: a component declared in here would be a
  // new type every render and the input would lose focus on each keystroke.
  function field({ field: f, children, wide }: { field: ReportField; children: React.ReactNode; wide?: boolean }) {
    const flagged = unsure.has(f);
    const required = REPORT_REQUIRED.includes(f) || (f === "reason_for_failure" && form.result === "fail");
    return (
      <div className={`space-y-1.5 ${wide ? "sm:col-span-2" : ""}`}>
        <Label className="flex items-center gap-1.5">
          {REPORT_LABELS[f]}
          {required ? " *" : ""}
          {flagged && (
            <button
              type="button"
              onClick={() => markChecked(f)}
              className="ml-auto inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800"
              aria-label={`Mark ${REPORT_LABELS[f]} as checked`}
            >
              <AlertTriangle className="h-3 w-3" /> Check — tap when right
            </button>
          )}
        </Label>
        <div className={flagged ? "rounded-md ring-2 ring-amber-400" : ""}>{children}</div>
      </div>
    );
  }

  function text({ field: f, type = "text", wide, placeholder }: { field: ReportField; type?: string; wide?: boolean; placeholder?: string }) {
    return field({
      field: f,
      wide,
      children: (
        <Input
          type={type}
          inputMode={type === "number" ? "decimal" : undefined}
          value={form[f]}
          placeholder={placeholder}
          onChange={(e) => set(f, e.target.value)}
        />
      ),
    });
  }

  function pick({ field: f, options, placeholder }: { field: ReportField; options: Option[]; placeholder?: string }) {
    return field({
      field: f,
      children: (
        <Select value={form[f]} onValueChange={(v) => set(f, String(v ?? ""))}>
          <SelectTrigger><SelectValue placeholder={placeholder ?? "Select"} /></SelectTrigger>
          <SelectContent>
            {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          </SelectContent>
        </Select>
      ),
    });
  }

  const unsureCount = unsure.size;

  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      <div className="flex items-center gap-3">
        <Link href={deviceId ? `/dashboard/backflow/${deviceId}` : "/dashboard/backflow"}>
          <Button variant="ghost" size="sm" className="gap-2 text-slate-500"><ArrowLeft className="w-4 h-4" /> Back</Button>
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Log test report</h1>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">1. Photo of the signed test report *</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-slate-600">
            The signed report is the legal record, so it comes first. The form below is filled from it — check anything in amber before saving.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => fileRef.current?.click()} disabled={reading || saving} className="gap-2">
              {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {reading ? "Reading the report…" : photo ? "Retake photo" : "Add photo of test report"}
            </Button>
            {photo && !reading && (
              <span className="inline-flex items-center gap-1 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Photo added</span>
            )}
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPhoto} />
          </div>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="The test report photo" className="max-h-72 rounded border border-slate-200 object-contain" />
          )}
          {unsureCount > 0 && (
            <p className="flex items-center gap-1.5 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4" /> {unsureCount} {unsureCount === 1 ? "box" : "boxes"} the reader wasn&apos;t sure of — check {unsureCount === 1 ? "it" : "them"} against the photo.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">2. Property</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {text({ field: "address_line1", wide: true, placeholder: "e.g. 94 Willandra Drive" })}
          {text({ field: "suburb" })}
          {text({ field: "postcode" })}
          {pick({ field: "water_authority", options: WATER_AUTHORITIES, placeholder: "Select water authority" })}
          {text({ field: "water_meter_number" })}
          {text({ field: "water_authority_property_number" })}
          {text({ field: "fire_service_meter_number" })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">3. Device</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {pick({ field: "device_type", options: DEVICE_TYPES })}
          {pick({ field: "protection_type", options: PROTECTION_TYPES })}
          {text({ field: "make" })}
          {text({ field: "model" })}
          {text({ field: "serial_number" })}
          {text({ field: "size_mm", type: "number" })}
          {text({ field: "location_description", wide: true, placeholder: "e.g. Front boundary" })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">4. Test</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {text({ field: "test_date", type: "date" })}
          {pick({ field: "test_type", options: TEST_TYPES })}
          {pick({ field: "result", options: RESULTS, placeholder: "Pass or fail" })}
          {text({ field: "mains_pressure_kpa", type: "number" })}
          {text({ field: "check_valve_1_kpa", type: "number" })}
          {pick({ field: "check_valve_1_leaked", options: YES_NO })}
          {text({ field: "check_valve_2_kpa", type: "number" })}
          {pick({ field: "check_valve_2_leaked", options: YES_NO })}
          {text({ field: "relief_valve_kpa", type: "number" })}
          {pick({ field: "relief_valve_opened", options: YES_NO })}
          {form.result === "fail" && (
            pick({ field: "reason_for_failure", options: FAILURE_REASONS.map((r) => ({ value: r, label: r })), placeholder: "Why it failed" })
          )}
          {pick({ field: "upstream_isolation_valve_tight", options: YES_NO })}
          {pick({ field: "downstream_isolation_valve_tight", options: YES_NO })}
          {pick({ field: "strainer_cleaned", options: YES_NO })}
          {pick({ field: "isolating_valves_padlocked", options: YES_NO })}
          {pick({ field: "complies_with_as_nzs_3500_1", options: YES_NO })}
          {text({ field: "test_kit_serial_number" })}
          {text({ field: "test_kit_calibration_date", type: "date" })}
          {text({ field: "tester_name" })}
          {text({ field: "tester_licence_number" })}
          {text({ field: "tester_phone", type: "tel" })}
          {field({
            field: "remarks",
            wide: true,
            children: <Textarea rows={2} value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />,
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">5. Contact for next year&apos;s test</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label>Link to a job (optional — brings the contact through)</Label>
            <div className="flex gap-2">
              <Input
                value={jobNumber}
                inputMode="numeric"
                placeholder="Job number"
                onChange={(e) => setJobNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); findJob(); } }}
              />
              <Button type="button" variant="outline" onClick={findJob} disabled={findingJob || !jobNumber.trim()}>
                {findingJob ? <Loader2 className="h-4 w-4 animate-spin" /> : "Find"}
              </Button>
            </div>
            {job && (
              <p className="text-sm text-slate-600">
                Linked to <Link className="underline" href={`/dashboard/jobs/${job.id}`}>#{job.job_number}</Link>
                {job.title ? ` — ${job.title}` : ""}{" "}
                <button type="button" className="ml-2 text-slate-500 underline" onClick={() => setJob(null)}>Remove</button>
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {text({ field: "contact_name" })}
            {text({ field: "contact_phone", type: "tel" })}
            {text({ field: "contact_email", type: "email", wide: true })}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-2 pb-8">
        {photo && problems.length > 0 && (
          <p className="text-sm text-slate-600">Still to fill in: {problems.join(", ")}.</p>
        )}
        <div className="flex justify-end gap-3">
          <Link href="/dashboard/backflow"><Button variant="outline" type="button">Cancel</Button></Link>
          <Button type="button" onClick={save} disabled={saving || reading || !photo}>
            {saving ? "Saving…" : "Save test report"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function LogTestReportPage() {
  return (
    <Suspense fallback={null}>
      <LogTestReportInner />
    </Suspense>
  );
}
