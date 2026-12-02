import { describe, it, expect } from "vitest";
import {
  userMessage,
  isPlainSentence,
  NO_CONNECTION_MESSAGE,
  NOT_ALLOWED_MESSAGE,
  DUPLICATE_MESSAGE,
  GENERIC_MESSAGE,
} from "@/lib/user-message";

describe("userMessage (web)", () => {
  it("keeps our routes' plain sentences", () => {
    expect(userMessage(new Error("That booking isn't yours."))).toBe("That booking isn't yours.");
    expect(userMessage({ error: "Job not found." })).toBe("Job not found.");
  });

  it("network failures", () => {
    expect(userMessage(new TypeError("Failed to fetch"))).toBe(NO_CONNECTION_MESSAGE);
    expect(userMessage({ message: "Load failed" })).toBe(NO_CONNECTION_MESSAGE);
  });

  it("hides database wording", () => {
    expect(userMessage({ message: 'new row violates row-level security policy for table "jobs"', code: "42501" })).toBe(NOT_ALLOWED_MESSAGE);
    expect(userMessage({ message: 'duplicate key value violates unique constraint "x_pkey"' })).toBe(DUPLICATE_MESSAGE);
    expect(userMessage({ message: 'column "foo" does not exist' })).toBe(GENERIC_MESSAGE);
    expect(userMessage(new Error("JSON Parse error: Unexpected token <"))).toBe(GENERIC_MESSAGE);
    expect(userMessage(new Error("Cannot read properties of undefined (reading 'id')"))).toBe(GENERIC_MESSAGE);
  });

  it("uses the caller's fallback", () => {
    expect(userMessage({ message: "PGRST116" }, "Couldn't load the job.")).toBe("Couldn't load the job.");
    expect(userMessage(null, "Try again.")).toBe("Try again.");
  });

  it("knows a plain sentence", () => {
    expect(isPlainSentence("Pick a cost centre first.")).toBe(true);
    expect(isPlainSentence("23505")).toBe(false);
    expect(isPlainSentence('{"error":1}')).toBe(false);
  });
});
