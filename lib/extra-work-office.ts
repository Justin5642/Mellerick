// Extra work (0144, a draft, not applied yet) — the OFFICE side, web only.
// Office/admin only throughout: amounts live here (a charge, an estimate, the
// invoice line), so nothing in this file is ever sent to a technician. The
// crew's shared rules are lib/extra-work.ts (mirrored on the phone).
//
//   parseDecideBody / parseOkBody   what POST /api/extra-work/[id]/decide and
//                                   /ok accept (fixed sentences)
//   pickDraftInvoice                which of the job's invoices a Charge goes on
//   putChargeOnInvoice              the charge's variation onto a draft invoice
//                                   (an existing draft, or a new one) — the same
//                                   lines "Variations to invoice" / approval make
//   loadExtraWorkQueue              the Approvals → Extra work queue
//   extraWorkReport                 Reports → Extra work sums (pure)
//
// Every read and write takes the CALLER's client — RLS and 0144's triggers decide.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EXTRA_WORK_NOTE_MAX,
  EXTRA_WORK_OUTCOMES,
  EXTRA_WORK_REASON_MAX,
  extraWorkHours,
  isExtraWorkNotSwitchedOn,
  isOverdue,
  queueOrder,
  type ExtraWorkLike,
  type ExtraWorkOutcome,
} from "@/lib/extra-work";
import { moneyTotals } from "@/lib/replace-line-items";
import { variationLineDescription } from "@/lib/variation-qty";
import { dateKeyInBusinessTZ } from "@/lib/date";

export const EXTRA_WORK_NOT_ON = "Extra work isn't switched on yet — the 0144 database update hasn't been applied.";
export const MAX_CHARGE = 1_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

export interface DecideInput {
  outcome: ExtraWorkOutcome;
  note: string | null;
  amount: number | null;
  estimate: number | null;
}

const toNumber = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

export function parseDecideBody(raw: unknown): { ok: true; value: DecideInput } | { ok: false; error: string } {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const outcome = b.outcome;
  if (typeof outcome !== "string" || !(EXTRA_WORK_OUTCOMES as readonly string[]).includes(outcome)) {
    return { ok: false, error: "Pick Charge, Variation, Warranty / rework or Absorb." };
  }
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > EXTRA_WORK_NOTE_MAX) return { ok: false, error: `Keep the note under ${EXTRA_WORK_NOTE_MAX} characters.` };
  const amount = toNumber(b.amount);
  const estimate = toNumber(b.estimate);
  if (Number.isNaN(amount) || Number.isNaN(estimate)) return { ok: false, error: "Enter amounts as numbers, e.g. 450 or 450.00." };
  if (outcome === "charge") {
    if (amount === null || amount <= 0) return { ok: false, error: "Enter the amount to charge." };
    if (amount > MAX_CHARGE) return { ok: false, error: "That amount looks too large — check it." };
  }
  if (outcome === "variation" && estimate !== null && (estimate < 0 || estimate > MAX_CHARGE)) {
    return { ok: false, error: "The estimated cost can't be less than $0 — check it." };
  }
  if (outcome === "absorb" && !note) return { ok: false, error: "Say why this isn't being charged." };
  return {
    ok: true,
    value: {
      outcome: outcome as ExtraWorkOutcome,
      note: note || null,
      amount: outcome === "charge" ? Math.round((amount as number) * 100) / 100 : null,
      estimate: outcome === "variation" && estimate !== null ? Math.round(estimate * 100) / 100 : null,
    },
  };
}

export function parseOkBody(raw: unknown): { ok: true; value: { status: "ok_given" | "ok_refused"; note: string | null } } | { ok: false; error: string } {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const answer = b.answer;
  if (answer !== "ok" && answer !== "refused") return { ok: false, error: "Answer OK or Don't go ahead." };
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > EXTRA_WORK_REASON_MAX) return { ok: false, error: `Keep the reply under ${EXTRA_WORK_REASON_MAX} characters.` };
  return { ok: true, value: { status: answer === "ok" ? "ok_given" : "ok_refused", note: note || null } };
}

// ---------------------------------------------------------------------------
// Charge → the job's draft invoice
// ---------------------------------------------------------------------------

export interface InvoiceCandidate {
  id: string;
  status: string | null;
  xero_invoice_id?: string | null;
  is_progress_claim?: boolean | null;
  created_at?: string | null;
}

/**
 * The draft a charge goes on: an ordinary (not a progress claim) draft that
 * isn't in Xero yet, the newest. null = make a new draft. A cancelled, sent or
 * pushed invoice is never changed.
 */
export function pickDraftInvoice(invoices: readonly InvoiceCandidate[]): string | null {
  const drafts = invoices
    .filter((i) => i.status === "draft" && !i.xero_invoice_id && !i.is_progress_claim)
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  return drafts[0]?.id ?? null;
}

export interface VariationForInvoice {
  id: string;
  job_id: string;
  variation_type_id?: string | null;
  custom_name?: string | null;
  quantity: number | string | null;
  unit?: string | null;
  rate?: number | string | null;
  total_amount?: number | string | null;
  invoice_id?: string | null;
  variation_types?: { name: string } | null;
}

/** The invoice line a variation makes — the same as approval's (lib/approve-job.ts). */
export function variationInvoiceLine(v: VariationForInvoice) {
  return {
    pricing_item_id: null,
    name: v.variation_types?.name ?? v.custom_name ?? "Variation",
    description: variationLineDescription(v) || null,
    quantity: 1,
    unit_price: Number(v.total_amount ?? Number(v.rate ?? 0) * Number(v.quantity ?? 0)),
  };
}

export type ChargeInvoiceResult =
  | { ok: true; invoiceId: string; created: boolean }
  | { ok: false; warning: string };

const NOT_ON_INVOICE =
  "The charge was saved as an approved variation, but it couldn't be put on an invoice. Add it from Approvals → Variations to invoice.";

/**
 * Put a charge's (approved, priced) variation on the job's draft invoice, or a
 * new draft if there is none, and link the variation to it (invoice_id) — as
 * the approval and "Variations to invoice" paths do. The decision itself has
 * already been saved, so a failure here is a warning, never a refusal.
 */
export async function putChargeOnInvoice(db: SupabaseClient, variationId: string, userId: string): Promise<ChargeInvoiceResult> {
  const { data: v, error: vErr } = await db
    .from("job_variations")
    .select("id, job_id, variation_type_id, custom_name, quantity, unit, rate, total_amount, invoice_id, variation_types(name)")
    .eq("id", variationId)
    .maybeSingle();
  if (vErr || !v) {
    if (vErr) console.error("extra work charge: variation read failed:", vErr.message);
    return { ok: false, warning: NOT_ON_INVOICE };
  }
  const variation = v as unknown as VariationForInvoice;
  if (variation.invoice_id) return { ok: true, invoiceId: variation.invoice_id, created: false };

  const [jobRes, invRes] = await Promise.all([
    db.from("jobs").select("id, job_number, title, customer_id, customer_po").eq("id", variation.job_id).maybeSingle(),
    db.from("invoices").select("id, status, xero_invoice_id, is_progress_claim, created_at").eq("job_id", variation.job_id),
  ]);
  // Fails closed: if the job's invoices can't be read, nothing is created (a
  // guess could make a second draft for the same work).
  if (jobRes.error || !jobRes.data || invRes.error) {
    console.error("extra work charge: job/invoices read failed:", jobRes.error?.message ?? invRes.error?.message);
    return { ok: false, warning: NOT_ON_INVOICE };
  }
  const job = jobRes.data as { id: string; job_number: number; title: string; customer_id: string; customer_po: string | null };
  const line = variationInvoiceLine(variation);
  let invoiceId = pickDraftInvoice((invRes.data ?? []) as InvoiceCandidate[]);
  let created = false;

  if (invoiceId) {
    const { error: itemErr } = await db.from("invoice_items").insert({ ...line, invoice_id: invoiceId });
    if (itemErr) {
      console.error("extra work charge: invoice line insert failed:", itemErr.message);
      return { ok: false, warning: NOT_ON_INVOICE };
    }
    const { data: items, error: itemsErr } = await db.from("invoice_items").select("quantity, unit_price").eq("invoice_id", invoiceId);
    if (!itemsErr) {
      const t = moneyTotals(((items ?? []) as Array<{ quantity: unknown; unit_price: unknown }>).map((i) => ({ quantity: Number(i.quantity), unit_price: Number(i.unit_price) })));
      const { error: totErr } = await db.from("invoices").update({ subtotal: t.subtotal, tax_amount: t.tax, total: t.total }).eq("id", invoiceId);
      if (totErr) console.error("extra work charge: invoice totals not updated:", totErr.message);
    }
  } else {
    const t = moneyTotals([{ quantity: line.quantity, unit_price: line.unit_price }]);
    const { data: inv, error: invErr } = await db
      .from("invoices")
      .insert({
        customer_id: job.customer_id,
        job_id: job.id,
        customer_po: job.customer_po ?? null,
        title: `#${job.job_number} — ${job.title}`,
        status: "draft",
        subtotal: t.subtotal,
        tax_amount: t.tax,
        total: t.total,
        created_by: userId,
      })
      .select("id")
      .single();
    if (invErr || !inv) {
      console.error("extra work charge: draft invoice not created:", invErr?.message);
      return { ok: false, warning: NOT_ON_INVOICE };
    }
    const { error: itemErr } = await db.from("invoice_items").insert({ ...line, invoice_id: inv.id });
    if (itemErr) {
      console.error("extra work charge: invoice line insert failed:", itemErr.message);
      const { error: rmErr } = await db.from("invoices").delete().eq("id", inv.id);
      if (rmErr) console.error("extra work charge: empty draft not removed:", rmErr.message);
      return { ok: false, warning: NOT_ON_INVOICE };
    }
    invoiceId = inv.id as string;
    created = true;
  }

  const { error: linkErr } = await db.from("job_variations").update({ invoice_id: invoiceId }).eq("id", variationId);
  if (linkErr) {
    console.error("extra work charge: variation not marked billed:", linkErr.message);
    return {
      ok: false,
      warning: "The charge is on the draft invoice, but the variation wasn't marked as billed. Check it on the job before invoicing again.",
    };
  }
  return { ok: true, invoiceId: invoiceId as string, created };
}

// ---------------------------------------------------------------------------
// The office queue
// ---------------------------------------------------------------------------

export const ENTRY_COLUMNS =
  "id, job_id, raised_by, status, note, started_at, finished_at, open_reason, ok_requested_at, ok_answered_at, ok_reply_note, sent_at, outcome, outcome_note, outcome_at, variation_id, mistake_id, created_at";

export interface OfficeEntry extends ExtraWorkLike {
  note: string | null;
  open_reason: string | null;
  ok_reply_note: string | null;
  outcome_note: string | null;
  outcome_at: string | null;
  variation_id: string | null;
  mistake_id: string | null;
}

export interface QueueItem {
  entry: OfficeEntry;
  job: { id: string; job_number: number; title: string; customer: string | null } | null;
  raisedBy: string | null;
  photos: { id: string; type: string; url: string | null }[];
  materials: { id: string; name: string; quantity: number | null; unit: string | null; docketUrl: string | null }[];
  /** Closed hours of the time clocked to it (or started → finished when none was clocked). */
  hours: number | null;
  /** Entries still clocked on to it. */
  running: number;
  overdue: boolean;
}

export type QueueLoad = { ready: false } | { ready: true; items: QueueItem[]; error: string | null };

/** Sum of closed work time per extra work entry, and how many are still running. */
export function timeByEntry(rows: readonly { extra_work_id: string | null; hours: number | string | null; clock_out: string | null; entry_type?: string | null }[]) {
  const out = new Map<string, { hours: number; running: number }>();
  for (const r of rows) {
    if (!r.extra_work_id || r.entry_type === "travel") continue;
    const cur = out.get(r.extra_work_id) ?? { hours: 0, running: 0 };
    if (r.clock_out) cur.hours = Math.round((cur.hours + (Number(r.hours) || 0)) * 100) / 100;
    else cur.running += 1;
    out.set(r.extra_work_id, cur);
  }
  return out;
}

const CHUNK = 100;
async function readIn<T>(db: SupabaseClient, table: string, columns: string, column: string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  const uniq = [...new Set(ids)];
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const { data, error } = await db.from(table).select(columns).in(column, uniq.slice(i, i + CHUNK));
    if (error) throw Object.assign(new Error(`${table}: ${error.message}`), { code: error.code });
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

/** Waiting on the office: OK requests and sent entries not yet decided. */
export async function loadExtraWorkQueue(db: SupabaseClient, nowMs = Date.now()): Promise<QueueLoad> {
  const { data, error } = await db
    .from("extra_work_entries")
    .select(ENTRY_COLUMNS)
    .is("outcome", null)
    .in("status", ["waiting_ok", "sent", "still_open"])
    .order("created_at")
    .limit(500);
  if (error) {
    if (isExtraWorkNotSwitchedOn(error)) return { ready: false };
    console.error("extra work queue read failed:", error.message);
    return { ready: true, items: [], error: "Couldn't load the extra work. Refresh to try again." };
  }
  const entries = queueOrder((data ?? []) as OfficeEntry[], nowMs);
  if (entries.length === 0) return { ready: true, items: [], error: null };
  const ids = entries.map((e) => e.id);

  let note: string | null = null;
  const safe = async <T>(p: Promise<T[]>): Promise<T[]> => {
    try {
      return await p;
    } catch (e) {
      console.error("extra work queue detail read failed:", e instanceof Error ? e.message : e);
      note = "Some details (photos, materials or time) couldn't be loaded.";
      return [];
    }
  };
  const [jobs, people, photos, materials, times] = await Promise.all([
    safe(readIn<{ id: string; job_number: number; title: string; customers: { name: string | null; company?: string | null } | null }>(db, "jobs", "id, job_number, title, customers(name, company)", "id", entries.map((e) => e.job_id))),
    safe(readIn<{ id: string; full_name: string | null }>(db, "profiles", "id, full_name", "id", entries.map((e) => e.raised_by).filter(Boolean) as string[])),
    safe(readIn<{ id: string; extra_work_id: string; storage_path: string; photo_type: string | null; created_at: string }>(db, "job_photos", "id, extra_work_id, storage_path, photo_type, created_at", "extra_work_id", ids)),
    safe(readIn<{ id: string; entry_id: string; name: string; quantity: number | null; unit: string | null; docket_photo_path: string | null; created_at: string }>(db, "extra_work_materials", "id, entry_id, name, quantity, unit, docket_photo_path, created_at", "entry_id", ids)),
    safe(readIn<{ extra_work_id: string | null; hours: number | null; clock_out: string | null; entry_type: string | null }>(db, "time_entries", "extra_work_id, hours, clock_out, entry_type", "extra_work_id", ids)),
  ]);

  // Signed URLs as the caller (office reads both buckets, money documents included).
  const sign = async (bucket: string, paths: string[]): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    if (paths.length === 0) return out;
    const { data: signed, error: sErr } = await db.storage.from(bucket).createSignedUrls(paths, 3600);
    if (sErr) {
      console.error(`extra work queue: signing ${bucket} failed:`, sErr.message);
      return out;
    }
    for (const s of signed ?? []) if (s.path && s.signedUrl) out.set(s.path, s.signedUrl);
    return out;
  };
  const [photoUrls, docketUrls] = await Promise.all([
    sign("job-photos", photos.map((p) => p.storage_path)),
    sign("job-documents", materials.map((m) => m.docket_photo_path).filter(Boolean) as string[]),
  ]);

  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const nameById = new Map(people.map((p) => [p.id, p.full_name]));
  const time = timeByEntry(times);
  const items: QueueItem[] = entries.map((e) => {
    const j = jobById.get(e.job_id);
    const t = time.get(e.id);
    return {
      entry: e,
      job: j ? { id: j.id, job_number: j.job_number, title: j.title, customer: j.customers?.company || j.customers?.name || null } : null,
      raisedBy: e.raised_by ? nameById.get(e.raised_by) ?? null : null,
      photos: photos
        .filter((p) => p.extra_work_id === e.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((p) => ({ id: p.id, type: p.photo_type ?? "general", url: photoUrls.get(p.storage_path) ?? null })),
      materials: materials
        .filter((m) => m.entry_id === e.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((m) => ({
          id: m.id,
          name: m.name,
          quantity: m.quantity == null ? null : Number(m.quantity),
          unit: m.unit,
          docketUrl: m.docket_photo_path ? docketUrls.get(m.docket_photo_path) ?? null : null,
        })),
      hours: t && t.hours > 0 ? t.hours : extraWorkHours(e),
      running: t?.running ?? 0,
      overdue: e.status !== "waiting_ok" && isOverdue(e, nowMs),
    };
  });
  return { ready: true, items, error: note };
}

/** Undecided extra work + OK requests (the sidebar's Approvals badge). */
export async function countExtraWorkWaiting(db: SupabaseClient): Promise<number | null> {
  const { count, error } = await db
    .from("extra_work_entries")
    .select("id", { count: "exact", head: true })
    .is("outcome", null)
    .in("status", ["waiting_ok", "sent", "still_open"]);
  if (error) return isExtraWorkNotSwitchedOn(error) ? 0 : null;
  return count ?? 0;
}

// ---------------------------------------------------------------------------
// Reports → Extra work (pure sums)
// ---------------------------------------------------------------------------

export interface ReportEntry {
  id: string;
  outcome: string | null;
  outcome_at: string | null;
  created_at: string;
  variation_id: string | null;
  mistake_id: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface ReportVariation {
  id: string;
  status: string;
  total_amount: number | string | null;
  client_approved_at?: string | null;
}

export interface ReportMonth {
  month: string;
  decided: number;
  charged: number;
  chargedValue: number;
  absorbed: number;
  absorbedHours: number;
  rework: number;
  reworkCost: number;
  /** Rework labour hours whose cost this viewer can't see (office). */
  reworkHiddenHours: number;
  variations: number;
}

export interface ExtraWorkReport {
  months: ReportMonth[];
  totals: Omit<ReportMonth, "month">;
  /** Variations from extra work with no client's written approval recorded yet (not rejected). */
  waitingOnClient: number;
  /** Variations from extra work still pending the office's pricing / approval. */
  pendingVariations: number;
  /** Entries waiting on the office now. */
  undecided: number;
}

const blankMonth = (month: string): ReportMonth => ({
  month,
  decided: 0,
  charged: 0,
  chargedValue: 0,
  absorbed: 0,
  absorbedHours: 0,
  rework: 0,
  reworkCost: 0,
  reworkHiddenHours: 0,
  variations: 0,
});

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Per decided month (Melbourne, by outcome_at): counts and values. Charged =
 * the charge variations' totals; absorbed hours = time clocked to the entry (or
 * started → finished); rework cost = the mistake's gross cost (lib/mistake-costs.ts,
 * labour hidden for office).
 */
export function extraWorkReport(input: {
  months: readonly string[];
  entries: readonly ReportEntry[];
  undecided: number;
  variations: ReadonlyMap<string, ReportVariation>;
  hoursByEntry: ReadonlyMap<string, number>;
  mistakeCost: ReadonlyMap<string, { gross: number; hiddenHours: number }>;
}): ExtraWorkReport {
  const byMonth = new Map(input.months.map((m) => [m, blankMonth(m)]));
  let waitingOnClient = 0;
  let pendingVariations = 0;
  for (const e of input.entries) {
    if (e.outcome === "variation" && e.variation_id) {
      const v = input.variations.get(e.variation_id);
      if (v && v.status !== "rejected") {
        if (!v.client_approved_at) waitingOnClient += 1;
        if (v.status === "pending_approval") pendingVariations += 1;
      }
    }
    if (!e.outcome) continue;
    const month = dateKeyInBusinessTZ(e.outcome_at ?? e.created_at).slice(0, 7);
    const row = byMonth.get(month);
    if (!row) continue;
    row.decided += 1;
    if (e.outcome === "charge") {
      row.charged += 1;
      const v = e.variation_id ? input.variations.get(e.variation_id) : undefined;
      row.chargedValue = round2(row.chargedValue + (Number(v?.total_amount) || 0));
    } else if (e.outcome === "absorb") {
      row.absorbed += 1;
      const h = input.hoursByEntry.get(e.id) ?? extraWorkHours(e) ?? 0;
      row.absorbedHours = round2(row.absorbedHours + h);
    } else if (e.outcome === "rework") {
      row.rework += 1;
      const c = e.mistake_id ? input.mistakeCost.get(e.mistake_id) : undefined;
      row.reworkCost = round2(row.reworkCost + (c?.gross ?? 0));
      row.reworkHiddenHours = round2(row.reworkHiddenHours + (c?.hiddenHours ?? 0));
    } else if (e.outcome === "variation") {
      row.variations += 1;
    }
  }
  const months = input.months.map((m) => byMonth.get(m)!);
  const totals = months.reduce<Omit<ReportMonth, "month">>(
    (t, r) => ({
      decided: t.decided + r.decided,
      charged: t.charged + r.charged,
      chargedValue: round2(t.chargedValue + r.chargedValue),
      absorbed: t.absorbed + r.absorbed,
      absorbedHours: round2(t.absorbedHours + r.absorbedHours),
      rework: t.rework + r.rework,
      reworkCost: round2(t.reworkCost + r.reworkCost),
      reworkHiddenHours: round2(t.reworkHiddenHours + r.reworkHiddenHours),
      variations: t.variations + r.variations,
    }),
    { decided: 0, charged: 0, chargedValue: 0, absorbed: 0, absorbedHours: 0, rework: 0, reworkCost: 0, reworkHiddenHours: 0, variations: 0 },
  );
  return { months, totals, waitingOnClient, pendingVariations, undecided: input.undecided };
}

// ---------------------------------------------------------------------------
// The client's written approval on a variation
// ---------------------------------------------------------------------------

export const CLIENT_APPROVAL_METHODS = [
  { value: "email", label: "Email" },
  { value: "signed", label: "Signed form" },
  { value: "text_message", label: "Text message" },
  { value: "other", label: "Other" },
] as const;
export type ClientApprovalMethod = (typeof CLIENT_APPROVAL_METHODS)[number]["value"];

export function clientApprovalMethodLabel(v: string | null | undefined): string {
  return CLIENT_APPROVAL_METHODS.find((m) => m.value === v)?.label ?? "—";
}

export function parseClientApproval(
  fields: { name?: unknown; date?: unknown; method?: unknown },
  todayKey: string,
): { ok: true; value: { client_approved_name: string; client_approved_at: string; client_approval_method: ClientApprovalMethod } } | { ok: false; error: string } {
  const name = typeof fields.name === "string" ? fields.name.trim() : "";
  if (!name) return { ok: false, error: "Who approved it? Enter their name." };
  if (name.length > 200) return { ok: false, error: "Keep the name under 200 characters." };
  const date = typeof fields.date === "string" ? fields.date.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return { ok: false, error: "Enter the date they approved it." };
  if (date > todayKey) return { ok: false, error: "The approval date can't be in the future." };
  const method = typeof fields.method === "string" ? fields.method : "";
  if (!CLIENT_APPROVAL_METHODS.some((m) => m.value === method)) return { ok: false, error: "Pick how they approved it." };
  return { ok: true, value: { client_approved_name: name, client_approved_at: date, client_approval_method: method as ClientApprovalMethod } };
}

export type ApprovalDocMime = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
export const MAX_DOC_BYTES = 5 * 1024 * 1024;

/** PDF, JPEG, PNG or WebP by their first bytes. */
export function sniffApprovalDoc(buf: Uint8Array): ApprovalDocMime | null {
  if (buf.length >= 5 && String.fromCharCode(...buf.slice(0, 5)) === "%PDF-") return "application/pdf";
  return sniffImage(buf);
}

export type ImageMime = "image/jpeg" | "image/png" | "image/webp";
export function sniffImage(buf: Uint8Array): ImageMime | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length >= 8 && png.every((b, i) => buf[i] === b)) return "image/png";
  if (buf.length >= 12 && String.fromCharCode(...buf.slice(0, 4)) === "RIFF" && String.fromCharCode(...buf.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export const extForMime = (m: ApprovalDocMime | ImageMime): string =>
  m === "application/pdf" ? "pdf" : m === "image/png" ? "png" : m === "image/webp" ? "webp" : "jpg";

/** A money-shaped path (…/variations/…) that storage_object_is_money_document() hides from technicians. */
export function clientApprovalDocPath(jobId: string, variationId: string, ts: number, ext: string): string {
  return `${jobId}/variations/client-approval-${variationId}-${ts}.${ext}`;
}

/** A money-shaped path (…/expense-receipt-…) that storage_object_is_money_document() hides from technicians. */
export function extraWorkDocketPath(jobId: string, entryId: string, ts: number, ext: string): string {
  return `${jobId}/expense-receipt-extra-work-${entryId}-${ts}.${ext}`;
}

// ---------------------------------------------------------------------------
// Reports → Extra work: the reads (as the caller)
// ---------------------------------------------------------------------------

export interface WaitingVariation {
  entryId: string;
  variationId: string;
  jobId: string;
  jobNumber: number | null;
  jobTitle: string | null;
  description: string | null;
  status: string;
  estimate: number | null;
}

export type ReportLoad =
  | { ready: false }
  | { ready: true; report: ExtraWorkReport; waiting: WaitingVariation[]; error: string | null };

/**
 * Everything the report needs, read as the caller (office/admin by RLS).
 * `withRates`: admin only — rework labour is costed at payroll rates; office
 * sees the hours with the cost hidden (lib/mistake-costs.ts).
 */
export async function loadExtraWorkReport(db: SupabaseClient, months: readonly string[], opts: { withRates: boolean }): Promise<ReportLoad> {
  const { fetchAllRows } = await import("@/lib/fetch-all-rows");
  const res = await fetchAllRows<ReportEntry & { job_id: string; outcome_note: string | null }>(
    (count) =>
      db
        .from("extra_work_entries")
        .select("id, job_id, outcome, outcome_at, outcome_note, created_at, variation_id, mistake_id, started_at, finished_at, status", count)
        .order("id") as never,
  );
  if (!res.ok) {
    if (isExtraWorkNotSwitchedOn({ code: res.code })) return { ready: false };
    console.error("extra work report read failed:", res.error);
    return { ready: true, report: extraWorkReport({ months, entries: [], undecided: 0, variations: new Map(), hoursByEntry: new Map(), mistakeCost: new Map() }), waiting: [], error: "Couldn't load the extra work. Refresh to try again." };
  }
  const entries = res.rows;
  const undecided = entries.filter((e) => !e.outcome && ["waiting_ok", "sent", "still_open"].includes((e as { status?: string }).status ?? "")).length;
  let error: string | null = null;
  const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      console.error("extra work report detail read failed:", e instanceof Error ? e.message : e);
      error = "Some figures couldn't be loaded, so totals may be low.";
      return fallback;
    }
  };

  const variationIds = entries.map((e) => e.variation_id).filter(Boolean) as string[];
  const absorbIds = entries.filter((e) => e.outcome === "absorb").map((e) => e.id);
  const reworkEntries = entries.filter((e) => e.outcome === "rework" && e.mistake_id);

  const [variations, times, mistakeCost] = await Promise.all([
    safe(
      readIn<ReportVariation & { job_id: string; custom_name: string | null; description: string | null; estimated_cost_ex_gst: number | null }>(
        db,
        "job_variations",
        "id, job_id, status, total_amount, client_approved_at, custom_name, description, estimated_cost_ex_gst",
        "id",
        variationIds,
      ),
      [],
    ),
    safe(readIn<{ extra_work_id: string | null; hours: number | null; clock_out: string | null; entry_type: string | null }>(db, "time_entries", "extra_work_id, hours, clock_out, entry_type", "extra_work_id", absorbIds), []),
    safe(
      (async () => {
        const out = new Map<string, { gross: number; hiddenHours: number }>();
        if (reworkEntries.length === 0) return out;
        const { loadMistakes, loadCostSources, withMoney } = await import("@/lib/mistakes-data");
        const loaded = await loadMistakes(db, { jobIds: reworkEntries.map((e) => e.job_id) });
        if (loaded.error) throw new Error(loaded.error);
        const wanted = new Set(reworkEntries.map((e) => e.mistake_id as string));
        const mistakes = loaded.mistakes.filter((m) => wanted.has(m.id));
        const lines = loaded.lines.filter((l) => wanted.has(l.mistake_id));
        const { sources } = await loadCostSources(db, lines, { withRates: opts.withRates });
        for (const m of withMoney(mistakes, lines, sources)) out.set(m.id, { gross: m.money.gross, hiddenHours: m.money.hiddenHours });
        return out;
      })(),
      new Map<string, { gross: number; hiddenHours: number }>(),
    ),
  ]);

  const byVariation = new Map(variations.map((v) => [v.id, v]));
  const hoursByEntry = new Map<string, number>();
  for (const [id, t] of timeByEntry(times)) hoursByEntry.set(id, t.hours);
  const report = extraWorkReport({ months, entries, undecided, variations: byVariation, hoursByEntry, mistakeCost });

  // Variations from extra work still waiting on the client's written approval.
  const waitingRows = entries.filter((e) => {
    if (e.outcome !== "variation" || !e.variation_id) return false;
    const v = byVariation.get(e.variation_id);
    return !!v && v.status !== "rejected" && !v.client_approved_at;
  });
  const jobs = await safe(readIn<{ id: string; job_number: number; title: string }>(db, "jobs", "id, job_number, title", "id", waitingRows.map((e) => e.job_id)), []);
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const waiting: WaitingVariation[] = waitingRows.map((e) => {
    const v = byVariation.get(e.variation_id as string)!;
    const j = jobById.get(e.job_id);
    return {
      entryId: e.id,
      variationId: v.id,
      jobId: e.job_id,
      jobNumber: j?.job_number ?? null,
      jobTitle: j?.title ?? null,
      description: v.custom_name ?? v.description ?? e.outcome_note,
      status: v.status,
      estimate: v.estimated_cost_ex_gst == null ? null : Number(v.estimated_cost_ex_gst),
    };
  });
  return { ready: true, report, waiting, error };
}
