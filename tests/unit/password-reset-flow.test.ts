import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";

// Reset emails must be sent from the server route (implicit link). A browser-client
// resetPasswordForEmail call is PKCE: its link only works in the browser that
// asked, so one sent by an admin for a technician never works (18 Dec 2026 auth audit).
describe("password reset links", () => {
  it("only the server route calls resetPasswordForEmail on the web", () => {
    const hits = execSync("git grep -l 'resetPasswordForEmail(' -- app components lib || true", { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .filter((f) => f !== "app/api/auth/forgot-password/route.ts");
    expect(hits).toEqual([]);
  });
});
