// The dashboard's route list, with no React and no icons, so both the sidebar
// and middleware.ts can import it.
//
// Kept separate from components/app-sidebar.tsx deliberately: middleware runs in
// the Edge runtime, and importing the sidebar there pulled React and the whole
// lucide icon set into the Edge bundle (109 kB) to read a list of strings.
//
// `tech: true` means a technician may open it. Everything else is office/admin.
// `admin: true` is shown to admins only (office gets a "for admins" page if
// they type the address — the route and RLS refuse them anyway).
//
// THIS IS NOT THE MONEY BOUNDARY AND MUST NEVER BECOME IT. RLS is, and stays:
// migrations 0027/0028/0034/0035/0038/0042/0045 already refuse a technician
// every financial row, so /dashboard/invoices renders empty and
// /dashboard/reports renders zeros with this file deleted. What it closes is
// confidentiality on the tables still carrying the wide-open baseline policy —
// the staff roster with colleague emails and phones (0000_baseline.sql:38), the
// customer book, and every job and schedule (baseline:131). Tightening those
// policies is the durable fix; this stops the app inviting people in meanwhile.

export type NavGroup = "work" | "sales" | "money" | "admin";
export type NavItem = { href: string; label: string; tech?: boolean; admin?: boolean; group: NavGroup };

/** The office/admin menu's sections (UX audit, Dec 2026), in order. */
export const NAV_GROUP_LABELS: Record<NavGroup, string> = { work: "Work", sales: "Sales", money: "Money", admin: "Admin" };
const GROUP_ORDER: NavGroup[] = ["work", "sales", "money", "admin"];

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", group: "work" },
  { href: "/dashboard/jobs", label: "Jobs", tech: true, group: "work" },
  { href: "/dashboard/my-jobs", label: "My Jobs", tech: true, group: "work" },
  { href: "/dashboard/approvals", label: "Approvals", group: "money" },
  { href: "/dashboard/schedule", label: "Schedule", group: "work" },
  { href: "/dashboard/customers", label: "Customers", group: "sales" },
  { href: "/dashboard/quotes", label: "Quotes", group: "sales" },
  { href: "/dashboard/invoices", label: "Invoices", group: "money" },
  { href: "/dashboard/supplier-pos", label: "Supplier POs", group: "money" },
  { href: "/dashboard/pricing", label: "Pricing", group: "sales" },
  { href: "/dashboard/inventory", label: "Inventory", group: "work" },
  { href: "/dashboard/fleet", label: "Fleet", group: "work" },
  { href: "/dashboard/backflow", label: "Backflow Testing", tech: true, group: "work" },
  { href: "/dashboard/my-licences", label: "My Licences", tech: true, group: "admin" },
  { href: "/dashboard/staff", label: "Staff", group: "admin" },
  { href: "/dashboard/licences", label: "Licences", admin: true, group: "admin" },
  { href: "/dashboard/reports", label: "Reports", group: "money" },
  { href: "/dashboard/overhead", label: "Overhead & Cost", admin: true, group: "money" },
  { href: "/dashboard/settings", label: "Settings", group: "admin" },
];

/** The routes one role may see. One definition, so the sidebar and the
 *  middleware redirect cannot drift into disagreeing. */
export function navItemsFor(role: string | undefined): NavItem[] {
  if (role === "technician") return NAV_ITEMS.filter((i) => i.tech);
  return role === "admin" ? NAV_ITEMS : NAV_ITEMS.filter((i) => !i.admin);
}

/**
 * The menu as sections for office and admin: Work, Sales, Money, Admin, each
 * keeping NAV_ITEMS' own order. A technician gets ONE unlabelled section —
 * their short list, unchanged.
 */
export function navSectionsFor(role: string | undefined): { group: NavGroup | null; label: string | null; items: NavItem[] }[] {
  const items = navItemsFor(role);
  if (role === "technician") return [{ group: null, label: null, items }];
  return GROUP_ORDER.map((g) => ({ group: g, label: NAV_GROUP_LABELS[g], items: items.filter((i) => i.group === g) })).filter((x) => x.items.length > 0);
}

/** Pages under a technician section that are still office-only. Creating a
 *  job is office-only in the mobile app and in the database (migration 0074). */
const TECH_DENIED = ["/dashboard/jobs/new"];

/** Whether a role may open a given dashboard path. */
export function mayOpen(role: string | undefined, path: string): boolean {
  if (role === "technician" && TECH_DENIED.some((d) => path === d || path.startsWith(`${d}/`))) return false;
  return navItemsFor(role).some((i) => path === i.href || path.startsWith(`${i.href}/`));
}
