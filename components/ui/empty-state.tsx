import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// One empty state for every list page (UX review, Dec 2026): an icon, a short
// line, an optional hint, and the page's primary action as a real button — not
// a small text link. Server-safe (no hooks), so server pages can use it too.
//
// `action` is either a link ({ href, label }) or any node (a client button that
// opens a form). Leave it out when the viewer can't act, or for a search that
// matched nothing — say what to try instead in `hint`.
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  hint?: ReactNode;
  action?: { href: string; label: string } | ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-16 text-center", className)}>
      <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-slate-100">
        <Icon className="size-6 text-slate-400" />
      </div>
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-sm text-slate-500">{hint}</p> : null}
      {action ? (
        <div className="mt-4">
          {isLinkAction(action) ? (
            <Link href={action.href} className={buttonVariants({ size: "lg", className: "px-4" })}>
              <Plus />
              {action.label}
            </Link>
          ) : (
            action
          )}
        </div>
      ) : null}
    </div>
  );
}

function isLinkAction(a: unknown): a is { href: string; label: string } {
  return typeof a === "object" && a !== null && "href" in a && "label" in a && typeof (a as { href: unknown }).href === "string";
}
