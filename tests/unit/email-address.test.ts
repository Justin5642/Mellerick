import { describe, expect, it } from "vitest";
import { incompleteAddresses, incompleteAddressMessage, isEmailAddress } from "@/lib/email-address";

describe("email address check", () => {
  it("accepts complete addresses", () => {
    expect(isEmailAddress("accounts@builder.com.au")).toBe(true);
    expect(isEmailAddress(" a.b+c@x.co ")).toBe(true);
  });
  it("refuses an address with no domain ending", () => {
    expect(isEmailAddress("emma@mellerick")).toBe(false);
    expect(isEmailAddress("emma")).toBe(false);
    expect(isEmailAddress("@mellerick.com")).toBe(false);
  });
  it("names the bad ones", () => {
    const bad = incompleteAddresses(["ok@a.com", "emma@mellerick"]);
    expect(bad).toEqual(["emma@mellerick"]);
    expect(incompleteAddressMessage(bad)).toContain("emma@mellerick isn't a complete email address");
  });
});
