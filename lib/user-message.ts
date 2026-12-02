// Plain-English error messages for the website (UX audit, Dec 2026) — the web
// twin of mobile/lib/userMessage.ts.
//
// Screens used to put `error.message` straight into a toast, so the office
// could be shown "new row violates row-level security policy for table …" or
// "Failed to fetch". This turns anything thrown (or a Supabase error object)
// into a sentence a person can act on.
//
// Our own API routes already answer in fixed, plain sentences ("That booking
// isn't yours.") — those pass through unchanged. Anything that looks technical
// is replaced. Callers keep logging the raw text to the console where they
// already did; only what is SHOWN changes.

export const NO_CONNECTION_MESSAGE = "Couldn't reach the server. Check your connection and try again.";
export const NOT_ALLOWED_MESSAGE = "You don't have permission to do that. Ask an admin if you think you should.";
export const DUPLICATE_MESSAGE = "That's already been saved.";
export const GENERIC_MESSAGE = "Something went wrong. Try again — if it keeps happening, tell an admin.";

const NETWORK = /failed to fetch|network ?error|network request failed|fetch failed|load failed|timed out|timeout|aborted|econnreset|enotfound|offline/i;
const PERMISSION = /permission denied|row-level security|\brls\b|not allowed|forbidden|\b401\b|\b403\b|42501|jwt expired|not authenticated/i;
const DUPLICATE = /duplicate key|already exists|23505/i;
// Words and shapes only a developer should see.
const TECHNICAL =
  /\b(violates|constraint|relation|column|schema|syntax|jwt|pgrst\d*|postgrest|supabase|sqlstate|undefined|null is not|cannot read propert|typeerror|referenceerror|json|unexpected (token|end)|errno|status code|http \d{3}|foreign key|uuid|invalid input syntax|does not exist|function)\b/i;

function rawText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const m = (error as { message?: unknown }).message;
    if (typeof m === "string") return m;
    const e = (error as { error?: unknown }).error;
    if (typeof e === "string") return e;
  }
  return "";
}

/** Does this read like a sentence a person wrote for the user? */
export function isPlainSentence(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 240) return false;
  if (TECHNICAL.test(t)) return false;
  if (/^[0-9A-Z_]{4,}\b/.test(t) && /\b[0-9A-Z]{5}\b/.test(t)) return false; // a leading code (23505, PGRST116)
  if (/[{}<>[\]`]|=>|::/.test(t)) return false;
  return /[a-z]/i.test(t);
}

/**
 * The message to show for an error.
 * @param fallback what to say when the error itself isn't fit to show.
 */
export function userMessage(error: unknown, fallback: string = GENERIC_MESSAGE): string {
  const text = rawText(error);
  if (!text) return fallback;
  if (NETWORK.test(text)) return NO_CONNECTION_MESSAGE;
  if (PERMISSION.test(text)) return NOT_ALLOWED_MESSAGE;
  if (DUPLICATE.test(text)) return DUPLICATE_MESSAGE;
  if (isPlainSentence(text)) return text.trim();
  return fallback;
}
