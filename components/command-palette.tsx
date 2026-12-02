"use client";

// Ctrl+K / ⌘K (or "/") command palette and the g-j / g-s / n shortcuts (UX
// review, Dec 2026). Searches run in the browser as the signed-in user, so RLS
// decides every row; lib/command-palette.ts decides what a role even asks for
// (technicians: jobs; office: + customers, invoices; admin: + staff). No money
// is selected — names, numbers and statuses only.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Briefcase, FileText, Loader2, Search, User, Users, ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn, formatInvoiceNumber } from "@/lib/utils";
import {
  cleanQuery,
  isTypingTarget,
  numberIn,
  PALETTE_DEBOUNCE_MS,
  PALETTE_LIMIT,
  quickActionsFor,
  searchKindsFor,
  shortcutFor,
  shortcutHelp,
} from "@/lib/command-palette";

interface Item {
  id: string;
  group: string;
  label: string;
  detail?: string;
  href: string;
  keys?: string;
  icon: typeof Search;
}

type Row = Record<string, unknown>;

/** Dispatch on window to open the palette (the sidebar's Search button). */
export const OPEN_PALETTE_EVENT = "mellerick:open-palette";

export function CommandPalette({ role }: { role: string | undefined }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const pendingG = useRef<number>(0);
  const seq = useRef(0);
  const kinds = useMemo(() => searchKindsFor(role), [role]);

  // ---- shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = isTypingTarget(e.target as HTMLElement | null);
      const combo = e.ctrlKey || e.metaKey;
      if (typing && !(combo && e.key.toLowerCase() === "k")) return;
      if (open && !combo) return;
      const r = shortcutFor(e, role, Date.now() - pendingG.current < 1000);
      if (!r) {
        pendingG.current = 0;
        return;
      }
      e.preventDefault();
      // Ctrl+K toggles; "/" only opens.
      if ("open" in r) setOpen((o) => (combo ? !o : true));
      else if ("pending" in r) pendingG.current = Date.now();
      else {
        pendingG.current = 0;
        router.push(r.go);
      }
    }
    // The sidebar's "Search" button opens it too.
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, [open, role, router]);

  // ---- search
  const search = useCallback(
    async (raw: string) => {
      const q = cleanQuery(raw);
      const mine = ++seq.current;
      if (q.length < 2 && numberIn(raw) === null) {
        setResults([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      const db = createClient();
      const n = numberIn(raw);
      const out: Item[] = [];
      try {
        // Customers matching the words — used for jobs and invoices too.
        let customerIds: string[] = [];
        if (q.length >= 2 && (kinds.includes("customers") || kinds.includes("jobs"))) {
          const { data } = await db.from("customers").select("id, name, company").or(`name.ilike.%${q}%,company.ilike.%${q}%`).limit(50);
          const rows = (data ?? []) as Row[];
          customerIds = rows.map((r) => String(r.id));
          if (kinds.includes("customers")) {
            for (const r of rows.slice(0, PALETTE_LIMIT)) {
              const company = (r.company as string | null)?.trim();
              out.push({ id: `c-${r.id}`, group: "Customers", label: company || String(r.name ?? "Customer"), detail: company && r.name ? String(r.name) : undefined, href: `/dashboard/customers/${r.id}`, icon: Users });
            }
          }
        }
        if (kinds.includes("jobs")) {
          let jq = db.from("jobs").select("id, job_number, title, status").order("created_at", { ascending: false }).limit(PALETTE_LIMIT);
          if (n !== null) jq = jq.eq("job_number", n);
          else jq = jq.or([`title.ilike.%${q}%`, ...(customerIds.length ? [`customer_id.in.(${customerIds.join(",")})`] : [])].join(","));
          const { data } = await jq;
          for (const r of (data ?? []) as Row[]) {
            out.push({ id: `j-${r.id}`, group: "Jobs", label: `#${r.job_number} ${r.title ?? ""}`.trim(), detail: String(r.status ?? "").replace("_", " "), href: `/dashboard/jobs/${r.id}`, icon: Briefcase });
          }
        }
        if (kinds.includes("invoices")) {
          let iq = db.from("invoices").select("id, invoice_number, title, status").order("created_at", { ascending: false }).limit(PALETTE_LIMIT);
          if (n !== null) iq = iq.eq("invoice_number", n);
          else iq = iq.or([`title.ilike.%${q}%`, `customer_po.ilike.%${q}%`, ...(customerIds.length ? [`customer_id.in.(${customerIds.join(",")})`] : [])].join(","));
          const { data } = await iq;
          for (const r of (data ?? []) as Row[]) {
            out.push({ id: `i-${r.id}`, group: "Invoices", label: `${formatInvoiceNumber(r.invoice_number as number)} ${r.title ?? ""}`.trim(), detail: String(r.status ?? ""), href: `/dashboard/invoices/${r.id}`, icon: FileText });
          }
        }
        if (kinds.includes("staff") && q.length >= 2) {
          const { data } = await db.from("profiles").select("id, full_name, role").ilike("full_name", `%${q}%`).limit(PALETTE_LIMIT);
          for (const r of (data ?? []) as Row[]) {
            out.push({ id: `s-${r.id}`, group: "Staff", label: String(r.full_name ?? "Staff member"), detail: String(r.role ?? ""), href: "/dashboard/staff", icon: User });
          }
        }
      } catch {
        // A failed search shows what came back; the quick actions still work.
      }
      if (mine !== seq.current) return;
      setResults(out);
      setLoading(false);
      setActive(0);
    },
    [kinds]
  );

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void search(query), PALETTE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, open, search]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
    }
  }, [open]);

  const actions = useMemo<Item[]>(() => {
    const words = query.trim().toLowerCase();
    return quickActionsFor(role)
      .filter((a) => !words || a.label.toLowerCase().includes(words))
      .slice(0, words ? 5 : 8)
      .map((a) => ({ id: a.id, group: "Go to", label: a.label, href: a.href, keys: a.keys, icon: ArrowRight }));
  }, [query, role]);

  const items = [...results, ...actions];

  function go(item: Item | undefined) {
    if (!item) return;
    setOpen(false);
    router.push(item.href);
  }

  function onInputKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(items[active]);
    }
  }

  if (!role) return null;
  let lastGroup = "";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[15%] translate-y-0 gap-0 p-0 sm:max-w-xl" showCloseButton={false}>
        <DialogTitle className="sr-only">Search and jump</DialogTitle>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder={kinds.length > 1 ? "Search jobs, customers, invoices… or type a page" : "Search jobs… or type a page"}
            aria-label="Search"
            role="combobox"
            aria-expanded
            aria-controls="command-palette-list"
            aria-activedescendant={items[active] ? `cp-${items[active].id}` : undefined}
            className="h-12 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Searching" />}
        </div>
        <ul id="command-palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && !loading && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing found.</li>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            const Icon = it.icon;
            return (
              <li key={it.id} role="none">
                {header && <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{header}</p>}
                <button
                  id={`cp-${it.id}`}
                  role="option"
                  aria-selected={i === active}
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(it)}
                  className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm", i === active ? "bg-accent text-accent-foreground" : "")}
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.detail && <span className="shrink-0 text-xs capitalize text-muted-foreground">{it.detail}</span>}
                  {it.keys && <kbd className="shrink-0 rounded border px-1.5 text-[11px] text-muted-foreground">{it.keys}</kbd>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">{shortcutHelp(role).join(" · ")}</p>
      </DialogContent>
    </Dialog>
  );
}
