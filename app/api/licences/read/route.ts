import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { consumeRateLimit, LICENCE_READ_LIMIT, rateLimitedResponse } from "@/lib/api/rate-limit";
import { reportError, reportFailure } from "@/lib/monitoring";
import { LicenceReadError, licenceReaderFailure, readLicencePhoto } from "@/lib/licence-read";
import { MAX_LICENCE_PHOTO_BYTES, sniffLicenceFile } from "@/lib/staff-licences";

// Read a photo or PDF of a licence or certificate (multipart, field "file") and return what is
// printed — number, expiry, classes, name — to PREFILL the Add licence form.
// Nothing is stored here; the person checks the form and presses Save.

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") return NextResponse.json({ error: "Take or choose a photo or PDF first." }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "The file was empty." }, { status: 400 });
  if (file.size > MAX_LICENCE_PHOTO_BYTES) {
    return NextResponse.json({ error: "This file is too large to read (over 5 MB). Fill the details in by hand." }, { status: 413 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffLicenceFile(bytes);
  if (!mime) return NextResponse.json({ error: "Only a photo (JPEG, PNG or WebP) or a PDF can be read." }, { status: 415 });

  if (!process.env.ANTHROPIC_API_KEY) {
    reportFailure("ANTHROPIC_API_KEY is not configured", { route: "api/licences/read", integration: "anthropic" });
    return NextResponse.json({ error: "The licence reader is not set up on the server. Fill the details in by hand." }, { status: 500 });
  }
  if (!(await consumeRateLimit(guard.userId, LICENCE_READ_LIMIT))) return rateLimitedResponse();

  try {
    const read = await readLicencePhoto(bytes, mime);
    return NextResponse.json({ read });
  } catch (err) {
    // Only LicenceReadError carries a sentence written for the person.
    if (err instanceof LicenceReadError) {
      const sentence = err.message;
      return NextResponse.json({ error: sentence }, { status: 422 });
    }
    console.error("licence read failed:", (err as { message?: string })?.message ?? err);
    reportError(err, { route: "api/licences/read", integration: "anthropic" });
    return NextResponse.json({ error: licenceReaderFailure(err) }, { status: 502 });
  }
}
