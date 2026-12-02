import { officeApi } from "./officeApi";

// Asks the web's /api/help/ask (Claude, answering from the in-app guide).
// Online only: the Help screen's topic search works without signal; this is
// the extra for a question the topics don't answer.

export interface HelpAnswer {
  answer: string;
  topicIds: string[];
}

export async function askHelp(question: string): Promise<HelpAnswer> {
  const data = await officeApi<{ answer?: unknown; topicIds?: unknown }>("/api/help/ask", {
    method: "POST",
    body: { question },
  });
  return {
    answer: typeof data.answer === "string" ? data.answer : "",
    topicIds: Array.isArray(data.topicIds) ? data.topicIds.filter((x): x is string => typeof x === "string") : [],
  };
}
