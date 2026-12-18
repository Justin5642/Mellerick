"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/dashboard/overhead", label: "Overview" },
  { href: "/dashboard/overhead/items", label: "Overhead lines" },
  { href: "/dashboard/overhead/employees", label: "Employee cost sheets" },
  { href: "/dashboard/overhead/margins", label: "Margin by person" },
  { href: "/dashboard/overhead/jobs", label: "Job performance" },
  { href: "/dashboard/overhead/settings", label: "Settings" },
];

export function OverheadTabs() {
  const path = usePathname();
  return (
    <nav className="flex flex-wrap gap-1 border-b border-slate-200" aria-label="Overhead calculator">
      {TABS.map((t) => {
        const active = t.href === "/dashboard/overhead" ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
              active ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
