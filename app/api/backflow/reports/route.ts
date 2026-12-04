import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireRole } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/monitoring";
import {
  MAX_REPORT_PHOTO_BYTES,
  buildReportRows,
  fillInSentence,
  matchDevice,
  matchSite,
  type DeviceCandidate,
  type SiteCandidate,
} from "@/lib/backflow-report";
import { sniffReportImage } from "@/lib/backflow-report-read";

// Save a backflow test logged from the photo of its signed report (0136, a draft until applied).
// Multipart: "file" = the report photo (required — it is the legal record),
// "data" = JSON of the form plus optional jobId / customerId / siteId /
// deviceId and the client's testId (a retry answers the same test).
//
// Rows are written as the CALLER (RLS decides, as for the hand-entered form).
// The photo goes to backflow-certificates at <deviceId>/reports/<testId>.<ext>
// with the service role — only after the caller has written the device, and
// it is removed again if the test can't be saved. Fixed sentences only.

export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "backflow-certificates";
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

function uuidOrNull(v: unknown): string | null {
  return typeof v === "string" && UUID.test(v) ? v.toLowerCase() : null;
}

/** ilike pattern for an exact, case-blind match. */
function exact(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;

  const form = await request.formData().catch(() => null);
  if (!form) return fail("The report could not be read from the request.", 400);
  const file = form.get("file");
  if (!file || typeof file === "string" || file.size === 0) return fail("Add the photo of the signed test report first.", 400);
  if (file.size > MAX_REPORT_PHOTO_BYTES) return fail("The report photo is too large (over 5 MB).", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffReportImage(bytes);
  if (!mime) return fail("The report photo must be a JPEG, PNG or WebP picture.", 415);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(String(form.get("data") ?? "{}"));
  } catch {
    return fail("The report could not be read from the request.", 400);
  }
  const { rows, problems } = buildReportRows(body);
  if (!rows) return fail(fillInSentence(problems), 400);

  const testId = uuidOrNull(body.testId) ?? randomUUID();
  const db = await callerClient(request);

  try {
    // A retry of a save that already landed.
    const { data: already } = await db.from("backflow_tests").select("id, device_id").eq("id", testId).maybeSingle();
    if (already) return NextResponse.json({ ok: true, testId: already.id, deviceId: already.device_id, existing: true });

    let customerId = uuidOrNull(body.customerId);
    let siteId = uuidOrNull(body.siteId);
    const jobId = uuidOrNull(body.jobId);
    if (jobId) {
      const { data: job } = await db.from("jobs").select("id, customer_id, site_id").eq("id", jobId).maybeSingle();
      if (!job) return fail("That job couldn't be found.", 404);
      customerId = customerId ?? job.customer_id ?? null;
      siteId = siteId ?? job.site_id ?? null;
    }
    if (!siteId) {
      const { data: sites } = await db
        .from("sites")
        .select("id, customer_id, address_line1, postcode")
        .eq("is_active", true)
        .ilike("address_line1", exact(rows.device.address_line1))
        .limit(20);
      const site = matchSite((sites ?? []) as SiteCandidate[], rows.device.address_line1, rows.device.postcode);
      if (site) {
        siteId = site.id;
        customerId = customerId ?? site.customer_id;
      }
    }

    // Which device: the one named, else the same serial / same meter at the same address.
    let deviceId = uuidOrNull(body.deviceId);
    const cols = "id, serial_number, make, address_line1, postcode, water_meter_number, customer_id, site_id, water_authority_property_number, fire_service_meter_number, location_description, sites(address_line1, postcode)";
    type Existing = DeviceCandidate & {
      customer_id: string | null;
      site_id: string | null;
      water_authority_property_number: string | null;
      fire_service_meter_number: string | null;
      location_description: string | null;
      suburb?: string | null;
      sites: { address_line1: string | null; postcode: string | null } | null;
    };
    let existing: Existing | null = null;
    if (deviceId) {
      const { data } = await db.from("backflow_devices").select(cols).eq("id", deviceId).maybeSingle();
      if (!data) return fail("That backflow device couldn't be found.", 404);
      existing = data as unknown as Existing;
    } else {
      const [bySerial, byMeter] = await Promise.all([
        db.from("backflow_devices").select(cols).eq("is_active", true).ilike("serial_number", exact(rows.device.serial_number)).limit(20),
        db.from("backflow_devices").select(cols).eq("is_active", true).ilike("water_meter_number", exact(rows.device.water_meter_number)).limit(20),
      ]);
      const seen = new Map<string, Existing>();
      for (const d of [...(bySerial.data ?? []), ...(byMeter.data ?? [])] as unknown as Existing[]) seen.set(d.id, d);
      const candidates = [...seen.values()].map((d) => ({
        ...d,
        site_address_line1: d.sites?.address_line1 ?? null,
        site_postcode: d.sites?.postcode ?? null,
      }));
      const hit = matchDevice(candidates, rows.device);
      existing = hit ? seen.get(hit) ?? null : null;
      deviceId = existing?.id ?? null;
    }

    if (existing) {
      // Fill what the device is missing; never overwrite what is on file.
      const patch: Record<string, unknown> = {};
      if (!existing.address_line1) {
        patch.address_line1 = rows.device.address_line1;
        patch.suburb = rows.device.suburb;
        patch.postcode = rows.device.postcode;
      }
      if (!existing.water_meter_number) patch.water_meter_number = rows.device.water_meter_number;
      if (!existing.water_authority_property_number && rows.device.water_authority_property_number)
        patch.water_authority_property_number = rows.device.water_authority_property_number;
      if (!existing.fire_service_meter_number && rows.device.fire_service_meter_number)
        patch.fire_service_meter_number = rows.device.fire_service_meter_number;
      if (!existing.location_description) patch.location_description = rows.device.location_description;
      if (!existing.customer_id && customerId) patch.customer_id = customerId;
      if (!existing.site_id && siteId) patch.site_id = siteId;
      if (Object.keys(patch).length) {
        const { error } = await db.from("backflow_devices").update(patch).eq("id", existing.id);
        if (error) {
          console.error("backflow report: device update failed:", error.code, error.message);
          return fail("The device's details couldn't be updated.", 500);
        }
      }
    } else {
      deviceId = randomUUID();
      const { error } = await db.from("backflow_devices").insert({
        id: deviceId,
        ...rows.device,
        customer_id: customerId,
        site_id: siteId,
        test_frequency_months: 12,
        created_by: guard.userId,
      });
      if (error) {
        console.error("backflow report: device insert failed:", error.code, error.message);
        return fail("The device couldn't be saved.", 500);
      }
    }

    const photoPath = `${deviceId}/reports/${testId}.${EXT[mime]}`;
    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(photoPath, bytes, { contentType: mime, upsert: true });
    if (uploadError) {
      console.error("backflow report: photo upload failed:", uploadError.message);
      return fail("The report photo couldn't be saved. Nothing was logged — try again.", 502);
    }

    const { error: testError } = await db.from("backflow_tests").insert({
      id: testId,
      device_id: deviceId,
      job_id: jobId,
      ...rows.test,
      report_photo_path: photoPath,
      tested_by: guard.userId,
    });
    if (testError) {
      await admin.storage.from(BUCKET).remove([photoPath]);
      console.error("backflow report: test insert failed:", testError.code, testError.message);
      return fail("The test couldn't be saved.", 500);
    }

    return NextResponse.json({ ok: true, testId, deviceId, newDevice: !existing });
  } catch (err) {
    console.error("backflow report save failed:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/backflow/reports" });
    return fail("The test couldn't be saved.", 500);
  }
}
