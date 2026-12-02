import Anthropic from "@anthropic-ai/sdk";
import { helpGuideText } from "@/lib/field-help";

// Answers a technician's "how do I …" question about the Mellerick Field app
// from the in-app guide (lib/field-help.ts). Used by /api/help/ask. The guide
// is the only source: the model is told not to invent buttons or features, and
// to send anything the guide doesn't cover to the office.

/** Fixed sentences for /api/help/ask (route files may only export handlers). */
export const HELP_ERRORS = {
  question: "Type a question (3 to 300 characters).",
  unavailable: "Couldn't get an answer just now — have a look at the topics below, or ask the office.",
} as const;

const HELP_MODEL = "claude-haiku-5-5";
const REFUSAL_FALLBACK_MODEL = "claude-opus-5-5";

export function helpSystemPrompt(): string {
  return `You are the help assistant inside "Mellerick Field", the phone app plumbers and drainers at Mellerick Plumbing use on site. A worker has typed a question about how to do something in the app. Answer ONLY from the guide below.

Rules:
- Reply with short numbered steps (at most 7), naming the buttons exactly as the guide does. One short lead-in line is fine; no long explanations.
- Plain Australian English, short sentences, no jargon. The reader may be on a site, in gloves.
- Never invent a button, screen or feature that isn't in the guide. If the guide doesn't cover it, say you're not sure and that they should ask the office — don't guess.
- If the question is about something the office does on the website (invoices, purchase orders, rates, pay, schedules for other people), say the office handles it.
- Never mention prices, rates, costs, wages or any dollar amounts.
- If the question isn't about using the app (e.g. a plumbing question, a personal question), say this help only covers the Mellerick Field app.
- Return only the answer text.

GUIDE
${helpGuideText()}`;
}

let client: Anthropic | null = null;

async function ask(model: Anthropic.Model, question: string): Promise<Anthropic.Message> {
  // A worker is waiting on this; fail fast rather than freeze the screen.
  client ??= new Anthropic({ timeout: 25_000, maxRetries: 1 });
  return client.messages.create({
    model,
    max_tokens: 1200,
    output_config: { effort: "low" },
    system: helpSystemPrompt(),
    messages: [{ role: "user", content: question }],
  });
}

/** Throws on any failure (API error, refusal, empty answer); the route decides how to degrade. */
export async function answerHelpQuestion(question: string): Promise<string> {
  let response = await ask(HELP_MODEL, question);
  if (response.stop_reason === "refusal") response = await ask(REFUSAL_FALLBACK_MODEL, question);
  if (response.stop_reason === "refusal") throw new Error("help answer was declined");
  const text = response.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
    .trim();
  if (!text) throw new Error("help answer was empty");
  return text;
}
