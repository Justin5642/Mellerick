import { describe, it, expect } from "vitest";
import { navItemsFor, navSectionsFor } from "@/lib/nav-items";

// The website menu in Work / Sales / Money / Admin sections (UX audit, Dec 2026).
describe("navSectionsFor", () => {
  it("gives technicians their short list, unchanged and unlabelled", () => {
    const s = navSectionsFor("technician");
    expect(s).toHaveLength(1);
    expect(s[0].label).toBeNull();
    expect(s[0].items).toEqual(navItemsFor("technician"));
  });

  it("groups office and admin in order, with nothing lost or repeated", () => {
    for (const role of ["office", "admin"]) {
      const s = navSectionsFor(role);
      expect(s.map((x) => x.label)).toEqual(["Work", "Sales", "Money", "Admin"]);
      const hrefs = s.flatMap((x) => x.items.map((i) => i.href)).sort();
      expect(hrefs).toEqual(navItemsFor(role).map((i) => i.href).sort());
    }
  });

  it("still keeps admin-only items from office", () => {
    expect(navSectionsFor("office").flatMap((x) => x.items).some((i) => i.href === "/dashboard/licences")).toBe(false);
    expect(navSectionsFor("admin").flatMap((x) => x.items).some((i) => i.href === "/dashboard/licences")).toBe(true);
  });
});
