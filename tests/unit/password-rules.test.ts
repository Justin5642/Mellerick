import { describe, it, expect } from "vitest";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/password-rules";
import { readFileSync } from "node:fs";

// Passwords: at least 8 characters (UX audit, Dec 2026).
describe("passwordProblem", () => {
  it("refuses fewer than 8 characters", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(passwordProblem("1234567")).toBe("Password must be at least 8 characters");
    expect(passwordProblem("12345678")).toBeNull();
  });
  it("checks the confirmation", () => {
    expect(passwordProblem("12345678", "12345679")).toBe("Passwords do not match");
    expect(passwordProblem("12345678", "12345678")).toBeNull();
  });
  it("matches the local Supabase Auth setting", () => {
    const toml = readFileSync("supabase/config.toml", "utf8");
    expect(toml).toMatch(new RegExp(`^minimum_password_length = ${MIN_PASSWORD_LENGTH}$`, "m"));
  });
});
