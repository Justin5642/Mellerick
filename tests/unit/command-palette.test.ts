import { describe, it, expect } from "vitest";
import { cleanQuery, numberIn, quickActionsFor, searchKindsFor, shortcutFor, isTypingTarget, shortcutHelp } from "@/lib/command-palette";

describe("searchKindsFor", () => {
  it("follows the menu's role rules", () => {
    expect(searchKindsFor("technician")).toEqual(["jobs"]);
    expect(searchKindsFor("office")).toEqual(["jobs", "customers", "invoices"]);
    expect(searchKindsFor("admin")).toEqual(["jobs", "customers", "invoices", "staff"]);
    expect(searchKindsFor(undefined)).toEqual([]);
  });
});

describe("cleanQuery", () => {
  it("drops PostgREST or() syntax and wildcards", () => {
    expect(cleanQuery("smith, (jones).%x_*")).toBe("smith jones x");
    expect(cleanQuery("  12  Smith   St ")).toBe("12 Smith St");
    expect(cleanQuery("a".repeat(80))).toHaveLength(60);
  });
});

describe("numberIn", () => {
  it("reads job and invoice numbers", () => {
    for (const q of ["1234", "#1234", "JOB-1234", "job 1234", "INV-01234"]) expect(numberIn(q)).toBe(1234);
    expect(numberIn("Smith 12")).toBeNull();
  });
});

describe("quickActionsFor", () => {
  it("never offers technicians New job or office pages", () => {
    const t = quickActionsFor("technician").map((a) => a.href);
    expect(t).not.toContain("/dashboard/jobs/new");
    expect(t).not.toContain("/dashboard/invoices");
    expect(quickActionsFor("office")[0].href).toBe("/dashboard/jobs/new");
    expect(quickActionsFor("office").map((a) => a.href)).not.toContain("/dashboard/licences");
    expect(quickActionsFor("admin").map((a) => a.href)).toContain("/dashboard/licences");
  });
});

describe("shortcutFor", () => {
  it("opens the palette", () => {
    expect(shortcutFor({ key: "k", ctrlKey: true }, "office", false)).toEqual({ open: true });
    expect(shortcutFor({ key: "K", metaKey: true }, "office", false)).toEqual({ open: true });
    expect(shortcutFor({ key: "/" }, "technician", false)).toEqual({ open: true });
  });
  it("g then j / s", () => {
    expect(shortcutFor({ key: "g" }, "office", false)).toEqual({ pending: "g" });
    expect(shortcutFor({ key: "j" }, "office", true)).toEqual({ go: "/dashboard/jobs" });
    expect(shortcutFor({ key: "s" }, "office", true)).toEqual({ go: "/dashboard/schedule" });
    expect(shortcutFor({ key: "s" }, "technician", true)).toBeNull();
  });
  it("n is New job for office/admin only", () => {
    expect(shortcutFor({ key: "n" }, "admin", false)).toEqual({ go: "/dashboard/jobs/new" });
    expect(shortcutFor({ key: "n" }, "technician", false)).toBeNull();
    expect(shortcutFor({ key: "n", ctrlKey: true }, "admin", false)).toBeNull();
  });
  it("help lists only what the role can use", () => {
    expect(shortcutHelp("technician").join(" ")).not.toMatch(/New job|Schedule/);
  });
});

describe("isTypingTarget", () => {
  it("knows fields", () => {
    expect(isTypingTarget({ tagName: "input" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", getAttribute: () => "combobox" })).toBe(true);
    expect(isTypingTarget({ tagName: "BUTTON", getAttribute: () => null })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
