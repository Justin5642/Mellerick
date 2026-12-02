// The command palette (Ctrl+K / ⌘K) and keyboard shortcuts (UX review, Dec
// 2026). Pure rules: what may be searched and offered for a role, how a query
// is made safe for PostgREST, and which key presses are shortcuts. Every search
// runs in the browser as the signed-in user, so RLS decides what comes back;
// these rules only decide what is ASKED, matching lib/nav-items.ts's role rules
// (technicians: jobs only; office: + customers and invoices; admin: + staff).

import { navItemsFor } from "./nav-items";

export const PALETTE_LIMIT = 8;
export const PALETTE_DEBOUNCE_MS = 200;

export type PaletteKind = "jobs" | "customers" | "invoices" | "staff";

/** What a role may search. */
export function searchKindsFor(role: string | undefined): PaletteKind[] {
  if (role === "technician") return ["jobs"];
  if (role === "admin") return ["jobs", "customers", "invoices", "staff"];
  if (role === "office") return ["jobs", "customers", "invoices"];
  return [];
}

/**
 * The query as plain words safe inside a PostgREST or() string: characters
 * that are or() syntax (, ( ) . :) or wildcards (% * _) and quotes are
 * dropped, whitespace collapsed, at most 60 characters. Empty = don't search.
 */
export function cleanQuery(q: string): string {
  return q
    .replace(/[,()%*_:"'\\.]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

/** A job or invoice number typed as "1234", "#1234", "JOB-1234" or "INV-0123". */
export function numberIn(q: string): number | null {
  const m = q.trim().match(/^(?:#|job-?|inv-?)?\s*0*(\d{1,7})$/i);
  return m ? Number(m[1]) : null;
}

export interface QuickAction {
  id: string;
  label: string;
  href: string;
  /** Shortcut shown beside it, if any. */
  keys?: string;
}

/**
 * Quick actions for a role: "New job" for office/admin (technicians can't
 * create jobs — lib/nav-items.ts TECH_DENIED), then every page the role's menu
 * has, in menu order.
 */
export function quickActionsFor(role: string | undefined): QuickAction[] {
  const pages = navItemsFor(role).map<QuickAction>((i) => ({
    id: i.href,
    label: `Go to ${i.label}`,
    href: i.href,
    keys: i.href === "/dashboard/jobs" ? "g j" : i.href === "/dashboard/schedule" ? "g s" : undefined,
  }));
  return role === "technician" ? pages : [{ id: "new-job", label: "New job", href: "/dashboard/jobs/new", keys: "n" }, ...pages];
}

/** The shortcuts, for the palette's help line. */
export function shortcutHelp(role: string | undefined): string[] {
  const lines = ["Ctrl+K or / — search", "g then j — Jobs"];
  if (navItemsFor(role).some((i) => i.href === "/dashboard/schedule")) lines.push("g then s — Schedule");
  if (role !== "technician") lines.push("n — New job");
  return lines;
}

/** Is the key press inside something the person is typing in? Then no shortcut fires. */
export function isTypingTarget(el: { tagName?: string; isContentEditable?: boolean; getAttribute?: (n: string) => string | null } | null): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  const role = el.getAttribute?.("role");
  return role === "textbox" || role === "combobox";
}

export type ShortcutResult = { open: true } | { go: string } | { pending: "g" } | null;

/**
 * One key press → what to do. `pendingG` is true when the previous key was a
 * lone "g" (within a second). Modifier combos other than Ctrl/⌘+K are ignored.
 */
export function shortcutFor(
  e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean },
  role: string | undefined,
  pendingG: boolean
): ShortcutResult {
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === "k") return { open: true };
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (key === "/") return { open: true };
  const may = (href: string) => navItemsFor(role).some((i) => i.href === href);
  if (pendingG) {
    if (key === "j" && may("/dashboard/jobs")) return { go: "/dashboard/jobs" };
    if (key === "s" && may("/dashboard/schedule")) return { go: "/dashboard/schedule" };
    return null;
  }
  if (key === "g") return { pending: "g" };
  if (key === "n" && role !== "technician" && (role === "office" || role === "admin")) return { go: "/dashboard/jobs/new" };
  return null;
}
