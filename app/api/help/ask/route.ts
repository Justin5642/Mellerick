import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/guards";
import { consumeRateLimit, rateLimitedResponse, FIELD_HELP_LIMIT } from "@/lib/api/rate-limit";
import { cleanHelpQuestion, searchHelp } from "@/lib/field-help";
import { answerHelpQuestion, HELP_ERRORS } from "@/lib/ai/field-help";
import { reportError, reportFailure } from "@/lib/monitoring";

// POST /api/help/ask { question } → { answer, topicIds }
//
// The phone's Help screen (Justin, 2 Dec 2026): a worker types "how do I …"
// and gets steps in the app's own words, answered by Claude from the in-app
// guide (lib/field-help.ts) — nothing else is sent: no job, customer or
// money data. topicIds are the guide topics that match, so the phone can show
// them under the answer (and it shows them on its own when this fails).
// Any active staff member may ask. Errors are fixed sentences.

export async function POST(request: NextRequest) {
  const guard = await requireRole(request, ["admin", "office", "technician"]);
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => ({}))) as { question?: unknown };
  const question = cleanHelpQuestion(body.question);
  if (!question) return NextResponse.json({ error: HELP_ERRORS.question }, { status: 400 });
  const topicIds = searchHelp(question, undefined, 5).map((t) => t.id);

  if (!process.env.ANTHROPIC_API_KEY) {
    reportFailure("ANTHROPIC_API_KEY is not configured", { route: "api/help/ask", integration: "anthropic" });
    return NextResponse.json({ error: HELP_ERRORS.unavailable, topicIds }, { status: 503 });
  }
  if (!(await consumeRateLimit(guard.userId, FIELD_HELP_LIMIT))) return rateLimitedResponse();

  try {
    const answer = await answerHelpQuestion(question);
    return NextResponse.json({ answer, topicIds });
  } catch (err) {
    console.error("help answer failed:", err instanceof Error ? err.message : "unknown");
    reportError(err, { route: "api/help/ask", integration: "anthropic" });
    return NextResponse.json({ error: HELP_ERRORS.unavailable, topicIds }, { status: 502 });
  }
}
