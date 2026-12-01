"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Copy, Printer, UserX } from "lucide-react";
import { notAttendedHeadline } from "@/lib/booking-attendance";
import { escapeHtml } from "@/lib/html";
import {
  notAttendedDays,
  notAttendedPeople,
  notAttendedText,
  notAttendedTitle,
  rowsForPerson,
  type NotAttendedRow,
} from "@/lib/not-attended-list";
import { cn } from "@/lib/utils";

export type { NotAttendedRow };

/**
 * "N bookings not attended" above the board (Justin, 27 Nov 2026) — office
 * and admin only; the page passes nothing for a technician. A past booking on
 * an open job, not flagged "Didn't make it", whose technician never clocked
 * on to that job on any of its days (lib/booking-attendance.ts). Follows
 * over-hours-summary.tsx.
 *
 * Filter by person (1 Dec 2026): All / each technician with a count; for the
 * list shown, **Copy list** (plain text to paste into a message) and **Print /
 * Save as PDF** (a print-friendly page) so the office can send it to them.
 * Job, address, days and cost centre — no money.
 */
export function NotAttendedSummary({ rows }: { rows: NotAttendedRow[] }) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const people = useMemo(() => notAttendedPeople(rows), [rows]);
  // A person whose last booking dropped off the list falls back to everyone.
  const staffId = person && people.some((p) => p.staffId === person) ? person : null;
  const shown = useMemo(() => rowsForPerson(rows, staffId), [rows, staffId]);
  if (rows.length === 0) return null;
  const name = staffId ? people.find((p) => p.staffId === staffId)?.name ?? null : null;

  const copy = async () => {
    const text = notAttendedText(rows, staffId);
    try {
      await navigator.clipboard.writeText(text);
      toast.success(name ? `Copied ${name}'s list — paste it into a message` : "Copied the list — paste it into a message");
    } catch {
      toast.error("Couldn't copy — use Print / Save as PDF instead");
    }
  };

  const print = () => {
    const w = window.open("", "_blank", "width=900,height=1000");
    if (!w) {
      toast.error("The print page was blocked — allow pop-ups for this site");
      return;
    }
    w.document.write(printHtml(shown, name));
    w.document.close();
    w.focus();
    // Give the new page a moment to lay out before the print dialog opens.
    setTimeout(() => w.print(), 250);
  };

  return (
    <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900" data-not-attended-summary>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex items-center gap-2">
          <UserX className="h-4 w-4 flex-shrink-0 text-amber-600" aria-hidden />
          {notAttendedHeadline(rows.length)}
        </span>
        {open ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
      </button>
      {open && (
        <div className="border-t border-amber-200">
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2" role="group" aria-label="Show bookings for">
            <PersonChip active={staffId == null} onClick={() => setPerson(null)} label="All" count={rows.length} />
            {people.map((p) => (
              <PersonChip key={p.staffId} active={staffId === p.staffId} onClick={() => setPerson(p.staffId)} label={p.name} count={p.count} />
            ))}
            <span className="ml-auto flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={copy}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                data-not-attended-copy
              >
                <Copy className="h-3.5 w-3.5" aria-hidden />
                Copy list
              </button>
              <button
                type="button"
                onClick={print}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                data-not-attended-print
              >
                <Printer className="h-3.5 w-3.5" aria-hidden />
                Print / Save as PDF
              </button>
            </span>
          </div>
          <ul className="divide-y divide-amber-200 border-t border-amber-200">
            {shown.map((r) => (
              <li key={r.bookingId} className="flex flex-wrap items-baseline gap-x-2 px-3 py-2">
                <Link href={`/dashboard/jobs/${r.jobId}`} className="font-semibold text-amber-950 hover:underline">
                  #{r.jobNumber} — {r.title}
                </Link>
                <span className="text-xs">
                  {staffId == null ? `${r.staffName} · ` : ""}
                  {notAttendedDays(r)}
                  {r.address ? ` · ${r.address}` : ""}
                  {r.costCentre ? ` · ${r.costCentre}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function PersonChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2 py-0.5 text-xs font-semibold",
        active ? "border-amber-600 bg-amber-600 text-white" : "border-amber-300 bg-white text-amber-900 hover:bg-amber-100",
      )}
    >
      {label} <span className={active ? "text-amber-100" : "text-amber-600"}>{count}</span>
    </button>
  );
}

/** A plain print page: title, date printed, one row per booking. Everything escaped. */
function printHtml(rows: readonly NotAttendedRow[], name: string | null): string {
  const title = notAttendedTitle(name);
  const printed = new Date().toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Melbourne" });
  const body = rows
    .map(
      (r) => `<tr>
  <td>${escapeHtml(notAttendedDays(r))}</td>
  ${name ? "" : `<td>${escapeHtml(r.staffName)}</td>`}
  <td><strong>#${escapeHtml(r.jobNumber)}</strong> ${escapeHtml(r.title)}</td>
  <td>${escapeHtml(r.address ?? "")}</td>
  <td>${escapeHtml(r.costCentre ?? "")}</td>
</tr>`,
    )
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { color: #475569; margin: 0 0 16px; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; vertical-align: top; padding: 6px 8px; border-bottom: 1px solid #cbd5e1; }
  th { background: #f1f5f9; font-size: 12px; text-transform: uppercase; letter-spacing: .03em; color: #475569; }
  @media print { body { margin: 12mm; } }
</style></head><body>
<h1>${escapeHtml(title)}</h1>
<p>Printed ${escapeHtml(printed)} · ${rows.length} booking${rows.length === 1 ? "" : "s"} where nobody clocked on. Please tell the office what happened on each.</p>
<table><thead><tr><th>Day</th>${name ? "" : "<th>Technician</th>"}<th>Job</th><th>Address</th><th>Cost centre</th></tr></thead>
<tbody>
${body}
</tbody></table>
</body></html>`;
}
