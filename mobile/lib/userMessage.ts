// Plain-English error messages for the crew (UX audit, Dec 2026).
//
// Screens used to put `e instanceof Error ? e.message : "Try again."` straight
// into an Alert, so a technician on site could be shown "new row violates
// row-level security policy for table …" or "Network request failed". This
// turns anything thrown into a sentence they can act on.
//
// Our own web routes already answer in fixed, plain sentences ("Uploading
// needs signal", "That booking isn't yours") — those pass through unchanged.
// Anything that looks technical is replaced.

import { isTransientFailure } from "./data/outbox/errors";

/** Said when a write went into the outbox: it is safe, it just hasn't left the phone. */
export const QUEUED_MESSAGE = "Saved on your phone — it will send when you have signal.";

export const NO_SIGNAL_MESSAGE = "No signal right now. Try again when you're back in coverage.";
export const NOT_ALLOWED_MESSAGE = "You don't have permission to do that. Ask the office if you think you should.";
export const GENERIC_MESSAGE = "Something went wrong. Try again — if it keeps happening, tell the office.";

// Words and shapes that only a developer should see.
const TECHNICAL =
  /\b(violates|constraint|relation|column|schema|syntax|jwt|token|pgrst\d*|postgrest|supabase|sqlstate|undefined|null is not|cannot read propert|typeerror|referenceerror|json|unexpected (token|end)|stack|errno|econn|enotfound|status code|\d{3} \(|http \d{3}|duplicate key|foreign key|uuid|invalid input syntax|function .*does not exist|permission denied|row-level security|rls)\b/i;
const SQLSTATE = /\b[0-9A-Z]{5}\b/; // 23505, 42501, MJ001…
const PERMISSION = /permission denied|row-level security|not allowed|forbidden|\b401\b|\b403\b|42501/i;
const DUPLICATE = /duplicate key|already exists|23505/i;

function rawText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return "";
}

/** Does this read like a sentence a person wrote for the crew? */
export function isPlainSentence(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 220) return false;
  if (TECHNICAL.test(t)) return false;
  // A bare code ("23505") or a message that leads with one.
  if (/^[0-9A-Z_]{4,}\b/.test(t) && SQLSTATE.test(t)) return false;
  if (/[{}<>\[\]`]|=>|::/.test(t)) return false;
  return /[a-z]/i.test(t);
}

/**
 * The message to show for an error.
 * @param fallback what to say when the error itself isn't fit to show.
 */
export function userMessage(error: unknown, fallback: string = GENERIC_MESSAGE): string {
  if (error && typeof error === "object" && (error as { queued?: unknown }).queued === true) return QUEUED_MESSAGE;
  const text = rawText(error);
  if (isTransientFailure(error) || /network request failed|offline|timed out/i.test(text)) return NO_SIGNAL_MESSAGE;
  if (PERMISSION.test(text)) return NOT_ALLOWED_MESSAGE;
  if (DUPLICATE.test(text)) return "That's already been saved.";
  if (isPlainSentence(text)) return text.trim();
  return fallback;
}
