import { userMessage, isPlainSentence, QUEUED_MESSAGE, NO_SIGNAL_MESSAGE, NOT_ALLOWED_MESSAGE, GENERIC_MESSAGE } from "./userMessage";

describe("userMessage", () => {
  it("keeps our routes' plain sentences", () => {
    expect(userMessage(new Error("Uploading needs signal."))).toBe("Uploading needs signal.");
    expect(userMessage(new Error("That booking isn't yours."))).toBe("That booking isn't yours.");
  });

  it("turns network failures into a signal message", () => {
    expect(userMessage(new TypeError("Network request failed"))).toBe(NO_SIGNAL_MESSAGE);
    expect(userMessage(new Error("Request timed out after 30s"))).toBe(NO_SIGNAL_MESSAGE);
  });

  it("hides database wording", () => {
    expect(userMessage(new Error('new row violates row-level security policy for table "jobs"'))).toBe(NOT_ALLOWED_MESSAGE);
    expect(userMessage(new Error('duplicate key value violates unique constraint "x_pkey"'))).toBe("That's already been saved.");
    expect(userMessage(new Error('column "foo" does not exist'))).toBe(GENERIC_MESSAGE);
    expect(userMessage(new Error("Cannot read properties of undefined (reading 'id')"))).toBe(GENERIC_MESSAGE);
    expect(userMessage({ message: "JSON Parse error: Unexpected token <" })).toBe(GENERIC_MESSAGE);
  });

  it("uses the caller's fallback", () => {
    expect(userMessage(new Error("PGRST116"), "Couldn't load the job.")).toBe("Couldn't load the job.");
    expect(userMessage(undefined, "Try again.")).toBe("Try again.");
  });

  it("says queued writes are safe", () => {
    expect(userMessage({ queued: true })).toBe(QUEUED_MESSAGE);
  });

  it("knows a plain sentence", () => {
    expect(isPlainSentence("Pick a reason first.")).toBe(true);
    expect(isPlainSentence("42501")).toBe(false);
    expect(isPlainSentence("{\"error\":1}")).toBe(false);
  });
});
