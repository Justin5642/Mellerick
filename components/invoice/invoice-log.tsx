"use client";

import { describeInvoiceEvent, sortEventsNewestFirst, type InvoiceEvent } from "@/lib/invoice-events";

/**
 * The invoice's activity log (0127, drafted): created, edited, sent (to whom, with
 * which files), Xero, payments. Office/admin pages only — RLS returns no rows
 * to anyone else.
 */
export function InvoiceLogList({ events, empty = "Nothing logged yet." }: { events: InvoiceEvent[]; empty?: string }) {
  if (events.length === 0) return <p className="text-sm text-slate-400">{empty}</p>;
  return (
    <ol className="space-y-3">
      {sortEventsNewestFirst(events).map((e) => {
        const d = describeInvoiceEvent(e);
        return (
          <li key={e.id} className="text-sm border-l-2 border-slate-200 pl-3">
            <p className="font-medium text-slate-800 break-words">{d.title}</p>
            {d.lines.map((line, i) => (
              <p key={i} className="text-xs text-slate-500 break-words">{line}</p>
            ))}
            {(d.when || d.who) && (
              <p className="text-xs text-slate-400">{[d.when, d.who].filter(Boolean).join(" · ")}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
