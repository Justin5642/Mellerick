/**
 * The invoice log (migration 0127, drafted, `invoice_events`) — "so we know if an
 * invoice has been sent (like Simpro)" (Justin, 1 Dec 2026).
 *
 * Created and edited rows are written by the database (a trigger on
 * invoices). The routes write the rest: emailed (send), pushed / updated in
 * Xero, payment recorded / removed, and paid in Xero (the poll). Office/admin
 * only by RLS; a payment row's detail carries its amount.
 *
 * Writing a row must never fail what it records: recordInvoiceEvent logs and
 * carries on, and is silent on a database without the table.
 */

export const INVOICE_EVENT_KINDS = [
  "created",
  "edited",
  "emailed",
  "marked_sent",
  "xero_pushed",
  "xero_updated",
  "payment_recorded",
  "payment_removed",
  "paid_in_xero",
  "marked_paid",
  // Credit notes to the builder (0139, a draft until applied).
  "credit_note_issued",
  "credit_note_voided",
  "credit_note_emailed",
  "credit_note_xero",
] as const;
export type InvoiceEventKind = (typeof INVOICE_EVENT_KINDS)[number];

export interface InvoiceEvent {
  id: string;
  invoice_id: string;
  kind: InvoiceEventKind | string;
  detail: Record<string, unknown> | null;
  created_at: string;
  actor_name?: string | null;
}

/** Select for reading the log with the actor's name. */
export const INVOICE_EVENT_SELECT = "id, invoice_id, kind, detail, created_at, profiles(full_name)";

const MISSING = new Set(["42P01", "PGRST205"]);
export function isMissingEventsTable(error: { code?: string | null } | null | undefined): boolean {
  return !!error && MISSING.has(error.code ?? "");
}

/** Rows as read with INVOICE_EVENT_SELECT → InvoiceEvent. */
export function toInvoiceEvents(rows: any[] | null | undefined): InvoiceEvent[] {
  return (rows ?? []).map((r) => {
    const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    return {
      id: r.id,
      invoice_id: r.invoice_id,
      kind: r.kind,
      detail: r.detail && typeof r.detail === "object" ? r.detail : null,
      created_at: r.created_at,
      actor_name: p?.full_name ?? null,
    };
  });
}

type InsertClient = {
  from: (table: string) => { insert: (row: Record<string, unknown>) => PromiseLike<{ error: any }> };
};

/**
 * Add one row. Never throws. The actor and time are set by the database
 * from the caller (0127's stamp trigger); the service role may pass a time.
 */
export async function recordInvoiceEvent(
  client: InsertClient,
  invoiceId: string,
  kind: InvoiceEventKind,
  detail: Record<string, unknown> = {},
  at?: string
): Promise<void> {
  try {
    const { error } = await client
      .from("invoice_events")
      .insert({ invoice_id: invoiceId, kind, detail, ...(at ? { created_at: at } : {}) });
    if (error && !isMissingEventsTable(error)) console.error(`invoice log: could not record ${kind}`, error.code ?? error);
  } catch (err) {
    console.error(`invoice log: could not record ${kind}`, err);
  }
}

/** "a@b.com, c@d.com; e@f.com" → ["a@b.com", "c@d.com", "e@f.com"] (≤ 20). */
export function recipientList(to: unknown): string[] {
  if (Array.isArray(to)) return to.flatMap((t) => recipientList(t)).slice(0, 20);
  if (typeof to !== "string") return [];
  return to
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes("@"))
    .slice(0, 20);
}

/** The detail of an "emailed" row: addresses and file NAMES only. */
export function emailedDetail(input: {
  to: unknown;
  attachments: string[];
  jobReport: boolean;
  resent: boolean;
}): Record<string, unknown> {
  return {
    to: recipientList(input.to),
    attachments: input.attachments.slice(0, 20).map((n) => String(n).slice(0, 200)),
    job_report: input.jobReport,
    resent: input.resent,
  };
}

/** "Fri 28 Nov, 2:15 pm", Melbourne time. */
export function logWhen(at: string | null | undefined): string | null {
  if (!at) return null;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Melbourne" });
  const time = d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
  return `${day.replace(",", "")}, ${time.toLowerCase()}`;
}

const FIELD_LABELS: Record<string, string> = {
  title: "title",
  customer: "customer",
  job: "job",
  site: "site",
  contact: "contact / supervisor",
  due_date: "due date",
  customer_po: "customer PO",
  notes: "notes",
  work_description: "description of works",
  lines: "line items",
  progress_claim: "progress claim",
  cancelled: "cancelled",
};

const METHOD_LABELS: Record<string, string> = {
  bank_transfer: "bank transfer",
  cash: "cash",
  card: "card",
  cheque: "cheque",
  other: "other",
};

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function money(v: unknown): string | null {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== "" ? `$${n.toFixed(2)}` : null;
}

const creditNo = (n: unknown) => (typeof n === "number" || typeof n === "string" ? `CN-${n}` : "");

// The reasons as the log shows them (lib/credit-notes.ts has the same words).
const CREDIT_REASON_WORDS: Record<string, string> = {
  po_item_removed: "Builder took it off their PO",
  scope_reduced: "Scope reduced",
  price_adjustment: "Price adjustment",
  other: "Other",
};

export interface DescribedEvent {
  title: string;
  /** Extra lines under the title (recipients, files…). */
  lines: string[];
  /** "Fri 28 Nov, 2:15 pm"; null for a backfilled row (when isn't known). */
  when: string | null;
  who: string | null;
}

/** One log row in words, for the invoice page and the job's Invoices tab. */
export function describeInvoiceEvent(e: InvoiceEvent): DescribedEvent {
  const d = e.detail ?? {};
  const backfilled = d.backfilled === true;
  const lines: string[] = [];
  let title: string;
  switch (e.kind) {
    case "created":
      title = d.manual === true ? "Created (manual invoice)" : "Created";
      break;
    case "edited": {
      const fields = strings(d.fields).map((f) => FIELD_LABELS[f] ?? f);
      title = fields.includes("cancelled") ? "Cancelled" : "Edited";
      const rest = fields.filter((f) => f !== "cancelled");
      if (rest.length) lines.push(`Changed: ${rest.join(", ")}`);
      break;
    }
    case "emailed": {
      const to = strings(d.to);
      title = `${d.resent === true ? "Resent" : "Sent"} by email${to.length ? ` to ${to.join(", ")}` : ""}`;
      const files = strings(d.attachments);
      if (files.length) lines.push(`Attached: ${files.join(", ")}`);
      if (d.job_report === true) lines.push("Job report and photos included");
      break;
    }
    case "marked_sent":
      title = "Sent";
      break;
    case "xero_pushed":
      title = "Pushed to Xero";
      if (typeof d.xero_number === "string" && d.xero_number) lines.push(`Xero number ${d.xero_number}`);
      break;
    case "xero_updated":
      title = "Updated in Xero";
      break;
    case "payment_recorded": {
      const amt = money(d.amount);
      const method = typeof d.method === "string" ? METHOD_LABELS[d.method] ?? d.method : null;
      title = `Payment recorded${amt ? ` — ${amt}` : ""}`;
      const parts = [typeof d.paid_on === "string" ? `paid ${d.paid_on}` : null, method].filter(Boolean);
      if (parts.length) lines.push(parts.join(" · "));
      break;
    }
    case "payment_removed": {
      const amt = money(d.amount);
      title = `Payment removed${amt ? ` — ${amt}` : ""}`;
      break;
    }
    case "paid_in_xero": {
      const amt = money(d.amount_paid);
      title = `Marked paid from Xero${amt ? ` — ${amt}` : ""}`;
      break;
    }
    case "marked_paid":
      title = "Paid";
      break;
    case "credit_note_issued": {
      const amt = money(d.total);
      title = `Credit note ${creditNo(d.credit_number)} issued${amt ? ` — −${amt}` : ""}`;
      const reason = typeof d.reason === "string" ? CREDIT_REASON_WORDS[d.reason] ?? null : null;
      if (reason) lines.push(reason);
      const before = money(d.po_value_before);
      const after = money(d.po_value_after);
      if (before && after) lines.push(`PO ${typeof d.po_number === "string" ? `${d.po_number} ` : ""}value lowered ${before} → ${after}`);
      break;
    }
    case "credit_note_voided":
      title = `Credit note ${creditNo(d.credit_number)} voided`;
      if (typeof d.void_reason === "string" && d.void_reason) lines.push(`Why: ${d.void_reason}`);
      break;
    case "credit_note_emailed": {
      const to = strings(d.to);
      title = `Credit note ${creditNo(d.credit_number)} emailed${to.length ? ` to ${to.join(", ")}` : ""}`;
      break;
    }
    case "credit_note_xero":
      title = `Credit note ${creditNo(d.credit_number)} sent to Xero`;
      if (typeof d.xero_number === "string" && d.xero_number) lines.push(`Xero number ${d.xero_number}`);
      break;
    default:
      title = String(e.kind);
  }
  if (backfilled) lines.push("Recorded before the log began — exact time not known");
  return { title, lines, when: backfilled ? null : logWhen(e.created_at), who: e.actor_name ?? null };
}

/** Newest first. */
export function sortEventsNewestFirst(events: InvoiceEvent[]): InvoiceEvent[] {
  return [...events].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/**
 * The one-line summary on the job's Invoices tab:
 * "Sent Fri 28 Nov, 2:15 pm to builder@x.com · In Xero · Paid".
 */
export function invoiceLogSummary(
  events: InvoiceEvent[],
  invoice: { status?: string | null; xero_invoice_id?: string | null }
): string[] {
  const parts: string[] = [];
  const newest = sortEventsNewestFirst(events);
  const sent = newest.find((e) => e.kind === "emailed");
  if (sent) {
    const to = strings(sent.detail?.to);
    const when = logWhen(sent.created_at);
    const count = newest.filter((e) => e.kind === "emailed").length;
    parts.push(
      `${count > 1 ? "Last sent" : "Sent"}${when ? ` ${when}` : ""}${to.length ? ` to ${to.join(", ")}` : ""}${count > 1 ? ` (${count} times)` : ""}`
    );
  } else if (newest.some((e) => e.kind === "marked_sent")) {
    parts.push("Sent (before the log began)");
  } else if (invoice.status === "draft") {
    parts.push("Not sent yet");
  }
  if (invoice.xero_invoice_id || newest.some((e) => e.kind === "xero_pushed")) parts.push("In Xero");
  if (invoice.status === "paid") parts.push("Paid");
  else if (invoice.status === "overdue") parts.push("Overdue");
  else if (invoice.status === "cancelled") parts.push("Cancelled");
  return parts;
}
