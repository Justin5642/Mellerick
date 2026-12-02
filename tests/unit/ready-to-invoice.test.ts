import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { clearReadyMessage } from "@/lib/ready-to-invoice";

describe("Ready to Invoice — already invoiced", () => {
  it("says the job comes off the list and Xero isn't touched", () => {
    const m = clearReadyMessage(0);
    expect(m).toMatch(/comes off Ready to Invoice/);
    expect(m).toMatch(/Nothing is sent or changed in Xero/);
    expect(m).not.toMatch(/variation/);
  });
  it("warns that unbilled variations stay on the list", () => {
    expect(clearReadyMessage(1)).toMatch(/1 unbilled variation will still show/);
    expect(clearReadyMessage(3)).toMatch(/3 unbilled variations will still show/);
  });
  it("only clears ready_to_invoice — never deletes or writes anything else", () => {
    const src = readFileSync("components/invoice/clear-ready-button.tsx", "utf8");
    expect(src).toMatch(/update\(\{ ready_to_invoice: false \}\)/);
    expect(src).not.toMatch(/\.delete\(/);
  });
  it("the queue links each row to its job", () => {
    const page = readFileSync("app/dashboard/invoices/page.tsx", "utf8");
    expect(page).toMatch(/href=\{`\/dashboard\/jobs\/\$\{job\.id\}`\}/);
    expect(page).toMatch(/<ClearReadyButton/);
  });
});
