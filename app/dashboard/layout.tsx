import { getViewer } from "@/lib/auth/viewer";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { CommandPalette } from "@/components/command-palette";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // Shared with the page below via React cache() — one auth + profile lookup.
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  const { user, profile } = viewer;

  // Route-level gating for technicians lives in middleware.ts, not here: a
  // layout cannot see the pathname, and hiding a sidebar link only changes what
  // is CLICKABLE — a typed or bookmarked /dashboard/staff still rendered the
  // full roster.

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-background">
      <AppSidebar
        userEmail={user.email}
        userName={profile?.full_name ?? undefined}
        userRole={profile?.role ?? undefined}
      />
      {/* Clears the fixed mobile top bar rendered by AppSidebar below md --
          its actual height is the 56px bar plus whatever safe-area clearance
          it added up top (real inset if the browser reports one, 44px floor
          otherwise -- see the detailed comment in app-sidebar.tsx on why a
          floor is needed even in a regular Safari tab). Desktop has no top
          bar so no offset needed there. */}
      {/* Ctrl+K / ⌘K search and the g j / g s / n shortcuts. */}
      <CommandPalette role={profile?.role ?? undefined} />
      <main className="flex-1 overflow-y-auto pt-[calc(max(env(safe-area-inset-top),44px)+3.5rem)] md:pt-0">
        {children}
      </main>
      {/* Faint brand watermark, pinned to the bottom-right corner of the
          viewport so it stays put while pages scroll and never collides
          with the sidebar. Non-interactive — purely decorative. */}
      <div
        aria-hidden
        className="pointer-events-none select-none fixed bottom-0 right-0 z-0 opacity-[0.06]"
      >
        <img src="/logo.png" alt="" className="w-[420px] max-w-[40vw]" />
      </div>
    </div>
  );
}
