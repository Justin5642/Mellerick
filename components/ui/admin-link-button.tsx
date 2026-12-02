import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ADMIN_ONLY_HINT } from "@/lib/admin-only";

// A button that goes somewhere only an admin may go (the route behind it is
// requireAdmin). For anyone else it is drawn disabled with "Admin only" as its
// tooltip, instead of a link the server would refuse (UX audit, Dec 2026).
export function AdminLinkButton({
  allowed,
  href,
  children,
  ...button
}: { allowed: boolean; href: string; children: ReactNode } & Omit<ComponentProps<typeof Button>, "children">) {
  if (allowed) {
    return (
      <Link href={href}>
        <Button {...button}>{children}</Button>
      </Link>
    );
  }
  return (
    <span title={ADMIN_ONLY_HINT} className="inline-flex">
      <Button {...button} disabled aria-disabled="true" aria-label={`${typeof children === "string" ? children : "This action"} — ${ADMIN_ONLY_HINT}`}>
        {children}
      </Button>
    </span>
  );
}
