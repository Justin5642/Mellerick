import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { HELP_TOPICS, cleanHelpQuestion, helpGuideText, searchHelp } from "@/lib/field-help";

// In-app help for the phone (Justin, 2 Dec 2026). The guide is searched on the
// phone offline and handed to Claude by /api/help/ask.

const requireRole = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireRole: (...a: unknown[]) => requireRole(...a) }));
let allowed = true;
vi.mock("@/lib/api/rate-limit", () => ({
  FIELD_HELP_LIMIT: { bucket: "field-help", max: 30, windowSeconds: 600 },
  consumeRateLimit: vi.fn(async () => allowed),
  rateLimitedResponse: () => new Response(JSON.stringify({ error: "Too many requests — wait a few minutes and try again." }), { status: 429 }),
}));
const answerHelpQuestion = vi.fn();
vi.mock("@/lib/ai/field-help", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/field-help")>()),
  answerHelpQuestion: (...a: unknown[]) => answerHelpQuestion(...a),
}));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn(), reportFailure: vi.fn() }));

const post = async (body: unknown) => {
  const { POST } = await import("@/app/api/help/ask/route");
  return POST(new NextRequest("http://x/api/help/ask", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
};

describe("the guide", () => {
  it("has topics with unique ids, a title and steps", () => {
    expect(HELP_TOPICS.length).toBeGreaterThanOrEqual(25);
    const ids = HELP_TOPICS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of HELP_TOPICS) {
      expect(t.id).toMatch(/^[a-z0-9-]+$/);
      expect(t.title.length).toBeGreaterThan(5);
      expect(t.steps.length).toBeGreaterThan(0);
      expect(t.keywords.length).toBeGreaterThan(0);
    }
  });

  it("never talks money — technicians read every word", () => {
    const text = helpGuideText();
    // "cost centre" is the stage's on-screen name, not money.
    expect(text).not.toMatch(/\$\s?\d|\bdollars?\b|\bwages?\b|\bmargins?\b|\brates?\b|\bcosts?\b(?! cent)|\bamounts?\b|\bpay\b/i);
  });

  it("is the same on the phone (identical from the first export)", () => {
    const fromFirstExport = (p: string) => {
      const s = readFileSync(join(process.cwd(), p), "utf8");
      return s.slice(s.search(/^export /m));
    };
    expect(fromFirstExport("mobile/lib/fieldHelp.ts")).toBe(fromFirstExport("lib/field-help.ts"));
  });
});

describe("searchHelp", () => {
  const top = (q: string) => searchHelp(q)[0]?.id ?? "";
  it("finds the right topic for everyday questions", () => {
    expect(top("how do I clock on")).toMatch(/clock/);
    expect(top("take a photo")).toMatch(/photo/);
    expect(top("my stuff isn't syncing")).toMatch(/sync/);
  });
  it("lists everything for an empty question and nothing for nonsense", () => {
    expect(searchHelp("  ").length).toBe(HELP_TOPICS.length);
    expect(searchHelp("zzqx qqzz")).toEqual([]);
  });
});

describe("cleanHelpQuestion", () => {
  it("trims and limits", () => {
    expect(cleanHelpQuestion("  how   do I  ")).toBe("how do I");
    expect(cleanHelpQuestion("hi")).toBeNull();
    expect(cleanHelpQuestion("x".repeat(301))).toBeNull();
    expect(cleanHelpQuestion(42)).toBeNull();
  });
});

describe("POST /api/help/ask", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    allowed = true;
    process.env.ANTHROPIC_API_KEY = "test";
    requireRole.mockResolvedValue({ ok: true, userId: "u1", role: "technician" });
  });

  it("refuses a signed-out caller", async () => {
    requireRole.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await post({ question: "how do I clock on" })).status).toBe(401);
    expect(answerHelpQuestion).not.toHaveBeenCalled();
  });

  it("refuses an empty question", async () => {
    const res = await post({ question: " " });
    expect(res.status).toBe(400);
  });

  it("answers with matching topic ids, sending only the question", async () => {
    answerHelpQuestion.mockResolvedValue("1. Tap Clock on.");
    const res = await post({ question: "how do I clock on", jobId: "secret" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.answer).toBe("1. Tap Clock on.");
    expect(body.topicIds.length).toBeGreaterThan(0);
    expect(answerHelpQuestion).toHaveBeenCalledWith("how do I clock on");
  });

  it("is rate limited", async () => {
    allowed = false;
    expect((await post({ question: "how do I clock on" })).status).toBe(429);
  });

  it("a failed answer is a fixed sentence plus the matching topics", async () => {
    answerHelpQuestion.mockRejectedValue(new Error("anthropic 529 overloaded"));
    const res = await post({ question: "take a photo" });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).not.toMatch(/529|overloaded/);
    expect(body.topicIds.length).toBeGreaterThan(0);
  });
});
