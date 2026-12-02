// In-app help for the Mellerick Field phone app (Justin, 2 Dec 2026: "a help
// function to show the boys how to do anything they ask"). One list of how-to
// topics, searched on the phone with no signal, and handed to Claude by
// /api/help/ask so a typed question gets an answer in the app's own words.
//
// Mirrored byte for byte from the first export at mobile/lib/fieldHelp.ts
// (tests/unit/field-help.test.ts) — change this file first, then copy.
// NO MONEY: technicians read every word of this, so it never mentions a price,
// rate or cost (the test checks).

export interface HelpTopic {
  id: string;
  title: string;
  keywords: string[];
  steps: string[];
  tip?: string;
}

const STOP_WORDS = new Set(
  "a an and are at be can do does for from get have how i if in is it its me my of on or the this to up what when where which why with you your".split(" ")
);

/** Lower-case words with punctuation removed and filler words dropped. */
export function helpWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

// "photos" finds "photo", "clocking" finds "clock".
function stem(word: string): string {
  return word.replace(/(ing|es|s|ed)$/, "") || word;
}

/** How well a topic answers a question; 0 = not at all. */
export function scoreHelpTopic(topic: HelpTopic, query: string): number {
  const q = query.toLowerCase().trim();
  const words = helpWords(q).map(stem);
  if (words.length === 0) return 0;
  let score = 0;
  for (const kw of topic.keywords) {
    const k = kw.toLowerCase();
    if (k.includes(" ") && q.includes(k)) score += 6;
  }
  const title = new Set(helpWords(topic.title).map(stem));
  const keys = new Set(topic.keywords.flatMap((k) => helpWords(k)).map(stem));
  const body = new Set(helpWords(`${topic.steps.join(" ")} ${topic.tip ?? ""}`).map(stem));
  for (const w of words) {
    if (title.has(w)) score += 3;
    if (keys.has(w)) score += 3;
    else if (body.has(w)) score += 1;
  }
  return score;
}

/** The best topics for a question, best first. An empty question lists them all. */
export function searchHelp(query: string, topics: readonly HelpTopic[] = HELP_TOPICS, limit = 8): HelpTopic[] {
  if (helpWords(query).length === 0) return [...topics];
  return topics
    .map((t, i) => ({ t, i, s: scoreHelpTopic(t, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.t);
}

/** The whole guide as plain text, for the AI's instructions. */
export function helpGuideText(topics: readonly HelpTopic[] = HELP_TOPICS): string {
  return topics
    .map((t) => [`## ${t.title} [${t.id}]`, ...t.steps.map((s, i) => `${i + 1}. ${s}`), ...(t.tip ? [`Tip: ${t.tip}`] : [])].join("\n"))
    .join("\n\n");
}

/** A question the help box accepts: 3–300 characters once trimmed. */
export const HELP_QUESTION_MAX = 300;
export function cleanHelpQuestion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const q = raw.replace(/\s+/g, " ").trim();
  return q.length >= 3 && q.length <= HELP_QUESTION_MAX ? q : null;
}

export const HELP_TOPICS: HelpTopic[] = [
  /*__TOPICS__*/
];
