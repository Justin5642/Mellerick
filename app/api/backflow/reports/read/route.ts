import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { BACKFLOW_REPORT_READ_LIMIT, consumeRateLimit, rateLimitedResponse } from "@/lib/api/rate-limit";
import { reportError, reportFailure } from "@/lib/monitoring";
import { MAX_REPORT_PHOTO_BYTES } from "@/lib/backflow-report";
import { ReportReadError, readReportPhoto, reportReaderFailure, sniffReportImage } from "@/lib/backflow-report-read";

// Read a photo of a signed backflow test report (multipart, field "file") and
// return what is written on it, plus the fields the reader wasn't sure of, to
// PREFILL the Log test report form (0136, a draft until applied). Nothing is stored here.

export const maxDuration = 120;

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Take or choose a photo of the report first." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The photo was empty." }, { status: 400 });
  if (file.size > MAX_REPORT_PHOTO_BYTES) {
    return NextResponse.json({ error: "This photo is too large to read (over 5 MB). Fill the details in by hand." }, { status: 413 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffReportImage(bytes);
  if (!mime) return NextResponse.json({ error: "Only JPEG, PNG or WebP photos can be read." }, { status: 415 });

  if (!process.env.ANTHROPIC_API_KEY) {
    reportFailure("ANTHROPIC_API_KEY is not configured", { route: "api/backflow/reports/read", integration: "anthropic" });
    return NextResponse.json({ error: "The report reader is not set up on the server. Fill the details in by hand." }, { status: 500 });
  }
  if (!(await consumeRateLimit(guard.userId, BACKFLOW_REPORT_READ_LIMIT))) return rateLimitedResponse();

  try {
    const read = await readReportPhoto(bytes, mime);
    return NextResponse.json({ read });
  } catch (err) {
    if (err instanceof ReportReadError) {
      const sentence = err.message;
      return NextResponse.json({ error: sentence }, { status: 422 });
    }
    console.error("backflow report read failed:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/backflow/reports/read", integration: "anthropic" });
    return NextResponse.json({ error: reportReaderFailure(err) }, { status: 502 });
  }
}
