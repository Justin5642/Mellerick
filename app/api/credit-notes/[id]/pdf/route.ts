import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/api/guards";
import { callerClient } from "@/lib/api/caller-client";
import { reportError } from "@/lib/monitoring";
import { isUuid } from "@/lib/booking-missed";
import { creditNoteFileName } from "@/lib/credit-notes";
import { loadCreditNoteContext, renderCreditNotePdf } from "@/lib/credit-notes-data";

// The credit note's PDF (0139, a draft until applied). Office/admin, read as the caller.
export const maxDuration = 30;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireOfficeOrAdmin(request);
  if (!guard.ok) return guard.response;
  if (!isUuid(id)) return NextResponse.json({ error: "Credit note not found." }, { status: 404 });
  try {
    const supabase = await callerClient(request);
    const loaded = await loadCreditNoteContext(supabase, id);
    if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status });
    const buffer = await renderCreditNotePdf(supabase, loaded.context);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${creditNoteFileName(loaded.context.note.credit_number)}"`,
      },
    });
  } catch (err) {
    console.error("credit note pdf error:", err);
    reportError(err, { route: "api/credit-notes/pdf", integration: "react-pdf" });
    return NextResponse.json({ error: "Couldn't make the PDF. Try again." }, { status: 500 });
  }
}
