"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Calculator,
  LayoutDashboard,
  Users,
  Briefcase,
  Calendar,
  FileText,
  Receipt,
  Package,
  DollarSign,
  LogOut,
  Wrench,
  ChevronLeft,
  ChevronRight,
  Settings,
  ClipboardCheck,
  BarChart3,
  Truck,
  Menu,
  X,
  Droplets,
  ShoppingCart,
  IdCard,
  BadgeCheck,
  Search,
} from "lucide-react";
import { OPEN_PALETTE_EVENT } from "@/components/command-palette";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useEffect, useState } from "react";
import { badgeText, type NavBadges } from "@/lib/nav-badges";
import { navSectionsFor } from "@/lib/nav-items";
import { ThemeToggle } from "@/components/theme-toggle";

// Icons live here; the route list and the role rule live in lib/nav-items.ts so
// middleware.ts can import them without dragging React into the Edge bundle.
const ICONS: Record<string, typeof LayoutDashboard> = {
  "/dashboard": LayoutDashboard,
  "/dashboard/jobs": Briefcase,
  "/dashboard/my-jobs": Wrench,
  "/dashboard/approvals": ClipboardCheck,
  "/dashboard/schedule": Calendar,
  "/dashboard/customers": Users,
  "/dashboard/quotes": FileText,
  "/dashboard/invoices": Receipt,
  "/dashboard/supplier-pos": ShoppingCart,
  "/dashboard/pricing": DollarSign,
  "/dashboard/inventory": Package,
  "/dashboard/fleet": Truck,
  "/dashboard/backflow": Droplets,
  "/dashboard/my-licences": IdCard,
  "/dashboard/staff": Users,
  "/dashboard/licences": BadgeCheck,
  "/dashboard/reports": BarChart3,
  "/dashboard/overhead": Calculator,
  "/dashboard/settings": Settings,
};

// "Office" tag beside the logo: this website is Mellerick Office; technicians
// use the Mellerick Field app on their phone. Keeps the two from being mixed up.
function OfficeBadge({ className }: { className?: string }) {
  return (
    <span
      title="Mellerick Office — the website for the office. Technicians use the Mellerick Field app."
      className={cn(
        "inline-flex items-center rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-white ring-1 ring-slate-600",
        className
      )}
    >
      Office
    </span>
  );
}

interface AppSidebarProps {
  userEmail?: string;
  userName?: string;
  userRole?: string;
}

export function AppSidebar({ userEmail, userName, userRole }: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = createClient();
  const [collapsed, setCollapsed] = useState(false);
  // Separate from `collapsed` (the desktop rail toggle) -- on phones there's
  // no room for a permanently-visible rail at all, so below md the sidebar
  // is an off-canvas drawer instead, opened via the hamburger button in the
  // mobile top bar and closed by tapping the backdrop or a nav link.
  const [mobileOpen, setMobileOpen] = useState(false);
  // What's waiting on the office (lib/nav-badges.ts) — office/admin only,
  // counts only. Re-read when the page changes (the browser caches 2 min).
  const [badges, setBadges] = useState<NavBadges>({});
  const officeView = userRole === "office" || userRole === "admin";
  useEffect(() => {
    if (!officeView) return;
    let live = true;
    fetch("/api/nav-badges")
      .then((r) => (r.ok ? r.json() : { badges: {} }))
      .then((j: { badges?: NavBadges }) => live && setBadges(j.badges ?? {}))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [officeView, pathname]);

  async function handleSignOut() {
    // "local": end THIS browser's session only. The default ("global") revoked
    // every session the person had, so signing out on the office PC also
    // logged them out of the app on their phone.
    await supabase.auth.signOut({ scope: "local" });
    toast.success("Signed out");
    router.push("/login");
    router.refresh();
  }

  const initials = userName
    ? userName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : userEmail?.slice(0, 2).toUpperCase() ?? "ME";

  return (
    <>
      {/* Mobile top bar -- replaces the always-visible desktop sidebar below
          md, since there's no room for a permanent rail on a phone. Fixed so
          it stays put while the page scrolls; layout.tsx pads the main
          content area to clear it.
          Root layout sets viewportFit: "cover" + a black-translucent iOS
          status bar, so content is allowed to draw under the notch/status
          bar/Dynamic Island. Confirmed on a real device (regular Safari tab,
          not "Add to Home Screen") that env(safe-area-inset-top) alone
          resolves to 0 there even though the page still visibly renders
          under the status bar -- the inset is apparently only populated in
          standalone/fullscreen mode, not a normal browser tab. So this uses
          max(...) with a hardcoded 44px fallback (the standard iOS status
          bar height) to guarantee clearance either way: real inset when one
          is reported, 44px floor when it isn't. */}
      <div
        className="md:hidden fixed top-0 left-0 right-0 z-40 bg-slate-900 border-b border-slate-700"
        style={{ paddingTop: "max(env(safe-area-inset-top), 44px)" }}
      >
        <div
          className="h-14 flex items-center gap-3"
          style={{ paddingLeft: "calc(env(safe-area-inset-left) + 1rem)", paddingRight: "calc(env(safe-area-inset-right) + 1rem)" }}
        >
          <button
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="text-slate-300 hover:text-white p-1 -ml-1"
          >
            <Menu className="w-6 h-6" />
          </button>
          <img src="/icon-192.png" alt="Mellerick Plumbing and Drainage" className="w-8 h-8 object-contain rounded" />
          <OfficeBadge />
        </div>
      </div>

      {/* Backdrop -- tapping it closes the drawer, same as picking a nav link */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          aria-hidden
          className="md:hidden fixed inset-0 z-40 bg-black/50"
        />
      )}

      <aside
        className={cn(
          "flex flex-col h-full bg-slate-900 text-slate-100 transition-all duration-300",
          // Mobile: off-canvas drawer, fixed above everything, slides in/out.
          "fixed inset-y-0 left-0 z-50 w-64",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          // Desktop (md+): back in normal flow, always visible, width driven
          // by the separate `collapsed` rail toggle instead.
          "md:relative md:z-auto md:translate-x-0",
          collapsed ? "md:w-16" : "md:w-60"
        )}
      >
        {/* Logo — white plate so the brand mark's dark text/blue outline reads
            clearly against the dark sidebar body. Collapsed state swaps to the
            square icon crop so it doesn't get squashed into the 64px rail.
            Extra top padding on mobile clears the same iOS safe-area inset
            as the top bar, so the close button here isn't stuck under the
            notch/status bar when the drawer is open (see top-bar comment
            above for why that inset matters). */}
        <div
          // The logo needs its white plate in dark mode too.
          data-keep-light
          className={cn(
            // justify-between so the mobile close button sits at the far
            // right; md:justify-center re-centers the logo on desktop where
            // that button is hidden (justify-between with only one visible
            // child would otherwise leave it flush left instead of centered).
            "flex items-center justify-between md:justify-center border-b border-slate-700 bg-white flex-shrink-0",
            "pt-[calc(max(env(safe-area-inset-top),44px)+0.75rem)] md:pt-4",
            collapsed ? "px-2 pb-3 md:pt-3" : "px-4 pb-4"
          )}
        >
          <img
            src={collapsed ? "/icon-192.png" : "/logo.png"}
            alt="Mellerick Plumbing and Drainage"
            className={collapsed ? "w-9 h-9 object-contain rounded" : "h-11 w-auto object-contain"}
          />
          {!collapsed && <OfficeBadge className="hidden md:inline-flex ml-2" />}
          {/* Close button -- mobile drawer only */}
          <button
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="md:hidden text-slate-500 hover:text-slate-800 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Collapse toggle -- desktop rail only; mobile uses the drawer's own
            open/close controls instead */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden md:flex absolute -right-3 top-6 z-10 items-center justify-center w-6 h-6 rounded-full bg-slate-700 border border-slate-600 text-slate-300 hover:bg-slate-600 transition-colors"
        >
          {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />}
        </button>

        {/* Nav */}
        <nav className="flex-1 px-2 py-4 space-y-1 overflow-y-auto">
          {/* Opens the Ctrl+K command palette (components/command-palette.tsx). */}
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
            }}
            aria-label="Search (Ctrl+K)"
            title="Search (Ctrl+K)"
            className="flex w-full items-center gap-3 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <Search className="w-4 h-4 flex-shrink-0" />
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Search…</span>
                <kbd className="hidden md:inline rounded border border-slate-600 px-1.5 text-[11px] text-slate-500">Ctrl K</kbd>
              </>
            )}
          </button>
          {navSectionsFor(userRole).map((section) => (
            <div key={section.group ?? "all"} className="space-y-1">
              {section.label && (collapsed ? (
                <div className="mx-2 mt-3 border-t border-slate-700" aria-hidden />
              ) : (
                <p className="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{section.label}</p>
              ))}
          {section.items.map(({ href, label }) => {
            const Icon = ICONS[href];
            const active = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
            return (
              <Link
                key={href}
                href={href}
                // Default prefetch: for these dynamic pages it fetches only up to
                // the route's loading.tsx, so a click shows the skeleton at once.
                // It used to be off because each prefetch ran middleware's auth
                // round trip to Singapore; middleware now verifies the JWT
                // locally and runs in sin1. Row links in lists stay
                // prefetch={false} — dozens per page would still each render.
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
                  active
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                )}
              >
                <span className="relative flex-shrink-0">
                  <Icon className="w-4 h-4" />
                  {collapsed && badgeText(badges[href as keyof NavBadges]) && (
                    <span className="absolute -right-1.5 -top-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-slate-900" aria-hidden />
                  )}
                </span>
                {!collapsed && <span className="truncate flex-1">{label}</span>}
                {!collapsed && badgeText(badges[href as keyof NavBadges]) && (
                  <span
                    className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white"
                    aria-label={`${badges[href as keyof NavBadges]} waiting`}
                  >
                    {badgeText(badges[href as keyof NavBadges])}
                  </span>
                )}
              </Link>
            );
          })}
            </div>
          ))}
        </nav>

        {/* User + theme + Sign out */}
        <div className="border-t border-slate-700 p-3 space-y-2">
          <ThemeToggle compact={collapsed} />
          {!collapsed && (
            <div className="flex items-center gap-3 px-2 py-2">
              <Avatar className="w-8 h-8 flex-shrink-0">
                <AvatarFallback className="bg-blue-600 text-white text-xs">{initials}</AvatarFallback>
              </Avatar>
              <div className="overflow-hidden">
                <p className="text-xs font-medium truncate">{userName || userEmail}</p>
                <p className="text-xs text-slate-500 capitalize">{userRole}</p>
              </div>
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            className={cn(
              "w-full text-slate-400 hover:text-white hover:bg-slate-800",
              collapsed ? "px-0 justify-center" : "justify-start gap-2"
            )}
          >
            <LogOut className="w-4 h-4 flex-shrink-0" />
            {!collapsed && "Sign out"}
          </Button>
        </div>
      </aside>
    </>
  );
}
