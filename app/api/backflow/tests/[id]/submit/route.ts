import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireUser } from "@/lib/api/guards";
import { isOfficeOrAdmin } from "@/lib/api/job-authz";
import { renderBackflowPdf } from "@/lib/pdf/render-backflow";
import { businessInfo } from "@/lib/business-info";
import { getResend, getFromAddress } from "@/lib/resend";
import { getWaterAuthorityEmail, getWaterAuthorityLabel } from "@/lib/backflow";
import { escapeHtml } from "@/lib/html";
import { reportError } from "@/lib/monitoring";

// Called from both the dashboard (browser session, cookies) and the mobile
// app (no cookies -- Bearer access token instead, same pattern as
// transcribe-voice-report). Whichever way the caller authenticates, the
// actual PDF render + email send always runs under the service-role key so
// it can read/write regardless of RLS and reach the private storage bucket.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const guard = await requireUser(request);
  if (!guard.ok) return guard.response;

  // Deliberate re-send of a corrected test (office/admin only) — see the dedupe
  // guard below. Absent/false, the call is idempotent.
  const { force } = ((await request.json().catch(() => ({}))) ?? {}) as { force?: boolean };

  const supabase = createAdminClient();

  try {
    const { data: test, error: testError } = await supabase
      .from("backflow_tests")
      .select("*, backflow_devices(*, customers(name), sites(address_line1, address_line2, suburb, state, postcode)), jobs(job_number)")
      .eq("id", id)
      .single();

    if (testError || !test) {
      return NextResponse.json({ error: "Backflow test not found" }, { status: 404 });
    }

    // Authorize per-record before submitting to a water authority: office/admin
    // may submit any test; a technician may submit only one they performed
    // (backflow_tests.tested_by). Prevents acting on another record by id.
    const officeOrAdmin = await isOfficeOrAdmin(supabase, guard.userId);
    if (!(test.tested_by === guard.userId || officeOrAdmin)) {
      return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    // ---- Water-authority submission dedupe (Q3) -----------------------------
    // Emailing a compliance report to the water authority is an EXTERNAL, not-
    // undoable side effect, so this endpoint must be idempotent: a retry (an
    // offline replay, a double-tap, a flaky network) must never send it twice.
    // Once submitted_to_water_authority_at is set we short-circuit and report
    // SUCCESS, so a queued offline op completes cleanly rather than retrying
    // forever. A genuinely corrected test can still be re-sent deliberately with
    // { force: true } — restricted to office/admin, never a technician.
    if (test.submitted_to_water_authority_at) {
      if (!force) {
        return NextResponse.json({
          success: true,
          alreadySubmitted: true,
          sentTo: test.submitted_to_email,
          submittedAt: test.submitted_to_water_authority_at,
        });
      }
      if (!officeOrAdmin) {
        return NextResponse.json(
          { error: "This test has already been submitted. Only office or admin staff can re-send it." },
          { status: 403 }
        );
      }
    }

    const device = test.backflow_devices;
    if (!device) {
      return NextResponse.json({ error: "This test has no associated device" }, { status: 400 });
    }

    const to = getWaterAuthorityEmail(device.water_authority);
    if (!to) {
      return NextResponse.json({ error: `No submission email configured for water authority "${device.water_authority}"` }, { status: 400 });
    }

    let signature: { data: Buffer; format: "png" | "jpg" } | null = null;
    if (test.signature_storage_path) {
      const { data: signatureBlob } = await supabase.storage.from("backflow-certificates").download(test.signature_storage_path);
      if (signatureBlob) {
        signature = { data: Buffer.from(await signatureBlob.arrayBuffer()), format: "png" };
      }
    }

    // The device's own street address (0136, a draft until applied) wins; else its site's.
    const ownAddress = [device.address_line1, device.suburb, device.postcode].filter(Boolean).join(", ");
    const siteAddress =
      ownAddress ||
      (device.sites
        ? [device.sites.address_line1, device.sites.address_line2, device.sites.suburb, device.sites.state, device.sites.postcode].filter(Boolean).join(", ")
        : null) ||
      null;
    const customerName = device.customers?.name || ownAddress || "Customer";

    // The photo of the signed report (0136) goes with the certificate — it is the legal record.
    let reportPhoto: { filename: string; content: string } | null = null;
    if (test.report_photo_path) {
      const { data: photoBlob } = await supabase.storage.from("backflow-certificates").download(test.report_photo_path);
      if (photoBlob) {
        const ext = test.report_photo_path.split(".").pop() || "jpg";
        reportPhoto = {
          filename: `backflow-signed-report-${device.id.slice(0, 8)}-${test.test_date}.${ext}`,
          content: Buffer.from(await photoBlob.arrayBuffer()).toString("base64"),
        };
      }
    }

    const pdfBuffer = await renderBackflowPdf({
      business: businessInfo,
      waterAuthority: device.water_authority,
      jobNumber: test.jobs?.job_number ?? null,
      customer: { name: device.customers?.name ?? (ownAddress || "Unknown customer") },
      siteAddress,
      device,
      test: { ...test, test_results: test.test_results ?? [] },
      signature,
    });

    const certificatePath = `${device.id}/${test.id}_${Date.now()}.pdf`;
    const { error: uploadError } = await supabase.storage.from("backflow-certificates").upload(certificatePath, pdfBuffer, {
      contentType: "application/pdf",
    });
    if (uploadError) {
      console.error("Backflow certificate upload failed:", uploadError.message);
      return NextResponse.json({ error: "Failed to save certificate" }, { status: 500 });
    }

    const authorityLabel = getWaterAuthorityLabel(device.water_authority);
    const resend = getResend();
    const { error: sendError } = await resend.emails.send({
      from: getFromAddress(),
      to,
      cc: businessInfo.email,
      subject: `Backflow Prevention Device Test Report — ${customerName}${siteAddress && siteAddress !== customerName ? ` (${siteAddress})` : ""}`,
      html: `
        <div style="font-family: sans-serif; color: #1e293b; line-height: 1.5;">
          <p>Hi ${escapeHtml(authorityLabel)} team,</p>
          <p>Please find attached the completed backflow prevention device inspection and test report for:</p>
          <p><strong>${escapeHtml(customerName)}</strong>${siteAddress && siteAddress !== customerName ? `<br/>${escapeHtml(siteAddress)}` : ""}</p>
          <p>Test date: <strong>${escapeHtml(test.test_date)}</strong> &middot; Result: <strong>${escapeHtml(String(test.result).toUpperCase())}</strong></p>
          <p>Thanks,<br/>${escapeHtml(businessInfo.name)}</p>
        </div>
      `,
      attachments: [
        {
          filename: `backflow-test-${device.id.slice(0, 8)}-${test.test_date}.pdf`,
          content: pdfBuffer.toString("base64"),
        },
        ...(reportPhoto ? [reportPhoto] : []),
      ],
    });

    if (sendError) throw new Error(sendError.message);

    const { error: updateError } = await supabase
      .from("backflow_tests")
      .update({
        certificate_storage_path: certificatePath,
        submitted_to_water_authority_at: new Date().toISOString(),
        submitted_to_email: to,
      })
      .eq("id", id);

    if (updateError) {
      // The email HAS gone; only the record of it failed. Say that, not the
      // Postgres text.
      console.error("Backflow test submitted but not marked:", updateError.message);
      return NextResponse.json(
        { error: "Report emailed to the water authority, but the test could not be marked as submitted" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, sentTo: to });
  } catch (err: unknown) {
    console.error("Submit backflow test error:", err);
    reportError(err, { route: "api/backflow/tests/submit", integration: "resend" });
    // Resend / storage / PDF text is logged and reported above, not returned.
    return NextResponse.json({ error: "Failed to submit backflow test" }, { status: 500 });
  }
}
