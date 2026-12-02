"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Search, X } from "lucide-react";
import { INVOICE_STATUS_FILTERS, type InvoiceStatusFilter } from "@/lib/invoice-search";

// Search box + status chips for the Invoices page (a server component).
// Typing updates ?q= after a short pause and the server searches the database
// (lib/invoice-search.ts); a chip updates ?status= at once.
export function InvoiceSearchBar({ initialQuery, status }: { initialQuery: string; status: InvoiceStatusFilter }) {
  const router = useRouter();
  const pathname = usePathname();
  const [search, setSearch] = useState(initialQuery);
  const [pending, startTransition] = useTransition();
  const applied = useRef(initialQuery);

  function go(q: string, s: InvoiceStatusFilter) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (s !== "all") params.set("status", s);
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  useEffect(() => {
    const q = search.trim();
    if (q === applied.current) return;
    const t = setTimeout(() => {
      applied.current = q;
      go(q, status);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status]);

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="relative w-full sm:max-w-md">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by builder, invoice no., job no., PO or title…"
          aria-label="Search invoices"
          className="pl-8 pr-8"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Invoice status">
        {INVOICE_STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => go(search.trim(), f.value)}
            aria-pressed={status === f.value}
            className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
              status === f.value
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {f.label}
          </button>
        ))}
        {pending && <span className="text-xs text-slate-400 self-center ml-1">Searching…</span>}
      </div>
    </div>
  );
}
