// Loading a job's hours for its invoice, and billing them (migration 0098).
//
// Two clients, deliberately:
//   db    — the CALLER's session. Reads the job's hours and invoice under RLS,
//           and calls apply_invoice_hours(), which checks office/admin itself
//           from auth.uid(). Never the service role, or that check sees nobody.
//   admin — service role, for the two rate sources RLS keeps from office staff:
//           staff_cost_profiles (admin-only, 0014) and billing_rate_config.
//           Callers authorise the user BEFORE passing it in.
//
// Every read throws on error. A failed read here does not mean "no hours" — it
// means we do not know, and billing from a guess goes to the customer.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildHourLines,
  defaultRates,
  groupHours,
  isBilled,
  isOnPo,
  quoteHourlyRate,
  totalHours,
  type HoursEntry,
  type HoursGroup,
  type RateChoice,
  type RateDefaults,
} from "@/lib/approved-hours";
import { DEFAULT_LABOUR_RATE_CONFIG } from "@/lib/labour-billing";
import { isMissingVariationColumn } from "@/lib/variation-time";
import { isExtraWorkNotSwitchedOn } from "@/lib/extra-work";

// Column list, not `*`: time_entries has column-level grants (0045) and `*`
// is refused outright. invoice_id needs 0098.
const HOURS_SELECT =
  "id, job_id, staff_id, entry_type, clock_in, clock_out, cost_center_id, invoice_id, profiles!time_entries_staff_id_fkey(full_name), po_cost_centers(name)";

function must<T>(res: { data: T; error: { message?: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what} could not be read — ${res.error.message ?? "unknown error"}`);
  return res.data;
}

/**
 * Cost centres whose hours are paid for by a builder PO (Justin, 2 Dec 2026):
 * a PO line whose purchase order has a value. Hours clocked to one are
 * allocated against that original PO — the work is fixed price, so they never
 * become "hours to invoice". Hours with no cost centre, or on a line of a $0 PO
 * (day work, a PO the office made only to hold a cost centre), stay billable.
 * Returns the PO number per covered line id.
 */
export async function poCoveredCostCentres(db: SupabaseClient, costCentreIds: string[]): Promise<Map<string, string>> {
  const covered = new Map<string, string>();
  const ids = [...new Set(costCentreIds.filter(Boolean))];
  if (ids.length === 0) return covered;
  const lines: Array<{ id: string; po_id: string | null }> = [];
  for (let i = 0; i < ids.length; i += 100) {
    const res = await db.from("po_cost_centers").select("id, po_id").in("id", ids.slice(i, i + 100));
    lines.push(...((must(res, "Cost centres") as any[]) ?? []));
  }
  const poIds = [...new Set(lines.map((l) => l.po_id).filter((x): x is string => !!x))];
  const pos = new Map<string, { po_number: string | null; total_value: number | null }>();
  for (let i = 0; i < poIds.length; i += 100) {
    const res = await db.from("purchase_orders").select("id, po_number, total_value").in("id", poIds.slice(i, i + 100));
    for (const r of ((must(res, "Purchase orders") as any[]) ?? [])) pos.set(r.id, r);
  }
  for (const l of lines) {
    const po = l.po_id ? pos.get(l.po_id) : undefined;
    if (po && Number(po.total_value ?? 0) > 0) covered.set(l.id, po.po_number?.trim() || "PO");
  }
  return covered;
}

/**
 * The job's builder POs that carry a value (total_value > 0), by job id → PO
 * numbers. Work on such a job is fixed price: Approve allocates it to the PO
 * instead of queuing an invoice (Justin, 2 Dec 2026).
 */
export async function pricedPosByJob(db: SupabaseClient, jobIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ids = [...new Set(jobIds.filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) {
    const res = await db.from("purchase_orders").select("job_id, po_number, total_value").in("job_id", ids.slice(i, i + 100)).order("po_number");
    for (const r of ((must(res, "Purchase orders") as any[]) ?? [])) {
      if (!(Number(r.total_value ?? 0) > 0)) continue;
      const list = out.get(r.job_id) ?? [];
      list.push(String(r.po_number ?? "").trim() || "PO");
      out.set(r.job_id, list);
    }
  }
  return out;
}

/** The PO an untagged entry goes against: only when the job has exactly one priced PO. */
export function singlePo(pos: string[] | undefined): string | null {
  return pos && pos.length === 1 ? pos[0] : null;
}

/** A job's PO line, as offered when allocating time to it. */
export interface PoLineOption {
  id: string;
  /** "PO 2542-1 · Sewer" */
  label: string;
}

export function poLineLabel(poNumber: string | null | undefined, lineName: string | null | undefined): string {
  const po = String(poNumber ?? "").trim();
  const name = String(lineName ?? "").trim() || "Cost centre";
  return po ? `PO ${po} · ${name}` : name;
}

/**
 * Every PO line (cost centre) on each job, by job id — what an unallocated
 * entry can be put against. Names and PO numbers only, never an amount.
 */
export async function poLinesByJob(db: SupabaseClient, jobIds: string[]): Promise<Map<string, PoLineOption[]>> {
  const out = new Map<string, PoLineOption[]>();
  const ids = [...new Set(jobIds.filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) {
    const res = await db
      .from("purchase_orders")
      .select("job_id, po_number, po_cost_centers(id, name)")
      .in("job_id", ids.slice(i, i + 100))
      .order("po_number");
    for (const r of ((must(res, "Purchase orders") as any[]) ?? [])) {
      const list = out.get(r.job_id) ?? [];
      const lines = [...(r.po_cost_centers ?? [])].sort((a: any, b: any) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
      for (const l of lines) list.push({ id: l.id, label: poLineLabel(r.po_number, l.name) });
      out.set(r.job_id, list);
    }
  }
  return out;
}

/**
 * Closed work entries for each job, keyed by job id. Time against a variation
 * (time_entries.variation_id, 0120 (draft)) is left out: it is billed through its
 * variation, and billing it as hours too would charge it twice. A database
 * without 0120 (draft) (the filter names a missing column) is read as before.
 */
export async function loadJobHours(db: SupabaseClient, jobIds: string[]): Promise<Map<string, HoursEntry[]>> {
  const byJob = new Map<string, HoursEntry[]>();
  if (jobIds.length === 0) return byJob;
  const read = (stageOnly: boolean, noExtraWork: boolean) => {
    let q = db
      .from("time_entries")
      .select(HOURS_SELECT)
      .in("job_id", jobIds)
      .eq("entry_type", "work")
      .not("clock_out", "is", null);
    if (stageOnly) q = q.is("variation_id", null);
    if (noExtraWork) q = q.is("extra_work_id", null);
    return q.order("clock_in");
  };
  // Extra work time (time_entries.extra_work_id, 0144 (draft)) is left out too:
  // the office decides how it's charged (a priced variation, rework or absorbed).
  let res = await read(true, true);
  if (res.error && isExtraWorkNotSwitchedOn(res.error) && /extra_work_id/.test(res.error.message ?? "")) res = await read(true, false);
  if (res.error && isMissingVariationColumn(res.error)) res = await read(false, false);
  const rows = must(res, "Time entries") as any[];
  // Entries already priced by an auto "Labour" job item (pre-0086).
  const labourRows = must(
    await db.from("job_items").select("time_entry_id").in("job_id", jobIds).not("time_entry_id", "is", null),
    "Job line items"
  ) as Array<{ time_entry_id: string }>;
  const hasLabourLine = new Set((labourRows ?? []).map((r) => r.time_entry_id));
  const onPo = await poCoveredCostCentres(db, (rows ?? []).map((r) => r.cost_center_id).filter(Boolean));
  // Hours with no cost centre on a job that has ONE priced builder PO go
  // against that PO too (Justin, 2 Dec 2026: allocate attendances to the PO we
  // already have, rather than invoice each one). With several POs nobody can
  // tell which one the time belongs to, so it stays unallocated until the
  // office picks a PO line for it (Approvals' hours panel, the Time tab).
  // Hours on a $0 PO line stay billable.
  const jobPos = await pricedPosByJob(db, [...new Set((rows ?? []).filter((r) => !r.cost_center_id).map((r) => r.job_id as string))]);

  for (const r of rows ?? []) {
    const entry: HoursEntry = {
      id: r.id,
      staff_id: r.staff_id,
      staff_name: r.profiles?.full_name ?? null,
      cost_center_id: r.cost_center_id ?? null,
      cost_center_name: r.po_cost_centers?.name ?? null,
      entry_type: r.entry_type,
      clock_in: r.clock_in,
      clock_out: r.clock_out,
      invoice_id: r.invoice_id ?? null,
      labour_line: hasLabourLine.has(r.id),
      on_po: r.cost_center_id ? onPo.get(r.cost_center_id) ?? null : singlePo(jobPos.get(r.job_id)),
    };
    const list = byJob.get(r.job_id) ?? [];
    list.push(entry);
    byJob.set(r.job_id, list);
  }
  return byJob;
}

/** Hours not on any invoice yet, grouped — what an approval carries to the invoice. */
export function unbilledGroups(entries: HoursEntry[]): HoursGroup[] {
  return groupHours(entries.filter((e) => !isBilled(e)));
}

/** What approving a job will carry onto its invoice — the Approvals screen's hours panel. */
export interface ApprovalHoursSummary {
  groups: HoursGroup[];
  total: number;
  /** Set when the hours could not be read: "no hours" and "could not check" must look different. */
  error: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const APPROVAL_HOURS_MAX_JOBS = 200;

/** `?jobIds=a,b,c` → distinct uuids, or null when empty, too many or malformed. */
export function parseApprovalJobIds(raw: string | null): string[] | null {
  const ids = [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > APPROVAL_HOURS_MAX_JOBS || !ids.every((id) => UUID.test(id))) return null;
  return ids;
}

/**
 * Unbilled hours for each pending job, keyed by job id. Used by the web
 * Approvals page (on the server) and GET /api/approvals/hours (the phone). A
 * failed read marks every job with `error` instead of throwing, so the screen
 * says it could not check rather than showing "no hours".
 */
export async function approvalHoursByJob(db: SupabaseClient, jobIds: string[]): Promise<Record<string, ApprovalHoursSummary>> {
  try {
    const entries = await loadJobHours(db, jobIds);
    return Object.fromEntries(
      jobIds.map((id) => {
        const groups = unbilledGroups(entries.get(id) ?? []);
        return [id, { groups, total: totalHours(groups), error: null }];
      })
    );
  } catch (e) {
    console.error("approvalHoursByJob: hours read failed", e);
    return Object.fromEntries(jobIds.map((id) => [id, { groups: [], total: 0, error: "the read failed — reload to try again" }]));
  }
}

export async function loadRateDefaults(admin: SupabaseClient, jobId: string, groups: HoursGroup[]): Promise<RateDefaults> {
  const staffIds = [...new Set(groups.map((g) => g.staffId))];
  const [quotesRes, profilesRes, configRes] = await Promise.all([
    admin
      .from("quotes")
      .select("status, created_at, quote_items(unit_price, created_at, pricing_items(pricing_type))")
      .eq("job_id", jobId)
      .neq("status", "declined")
      .order("created_at"),
    staffIds.length
      ? admin.from("staff_cost_profiles").select("staff_id, charge_out_rate").in("staff_id", staffIds)
      : Promise.resolve({ data: [], error: null }),
    admin.from("billing_rate_config").select("qualified_base_rate").eq("id", true).maybeSingle(),
  ]);
  const quotes = (must(quotesRes, "Quotes") ?? []) as any[];
  const profiles = (must(profilesRes as any, "Staff charge-out rates") ?? []) as any[];
  const config = must(configRes, "Billing rates") as any;

  // An accepted quote wins over a sent or draft one.
  const ordered = [...quotes.filter((q) => q.status === "accepted"), ...quotes.filter((q) => q.status !== "accepted")];
  const lines = ordered.flatMap((q) =>
    [...(q.quote_items ?? [])]
      .sort((a: any, b: any) => String(a.created_at).localeCompare(String(b.created_at)))
      .map((i: any) => ({ unit_price: i.unit_price, pricing_type: i.pricing_items?.pricing_type ?? null }))
  );

  const companyRate = Number(config?.qualified_base_rate);
  return defaultRates({
    groups,
    quoteRate: quoteHourlyRate(lines),
    chargeOutByStaff: Object.fromEntries(profiles.map((p) => [p.staff_id, p.charge_out_rate == null ? null : Number(p.charge_out_rate)])),
    companyRate: Number.isFinite(companyRate) && companyRate > 0 ? companyRate : DEFAULT_LABOUR_RATE_CONFIG.qualifiedBaseRate,
  });
}

export interface InvoiceHoursView {
  invoiceId: string;
  jobId: string | null;
  /** Hours not billed anywhere yet, plus hours already billed on THIS invoice. */
  groups: Array<HoursGroup & { billedHere: boolean }>;
  unbilledHours: number;
  billedHereHours: number;
  /** Hours on this job billed elsewhere (another invoice, or an auto Labour line). Shown, not re-billed. */
  billedElsewhereHours: number;
  /** Hours allocated against a priced builder PO — fixed price, never billed as hours. Shown, not priced. */
  onPoHours: number;
  defaults: RateDefaults | null;
  locked: boolean;
  /** Where a copy of this invoice already lives: Xero, the customer's inbox, or nowhere yet. */
  outside: "xero" | "sent" | null;
}

/** `admin` null skips the rate defaults (the apply path recomputes groups only). */
export async function loadInvoiceHours(db: SupabaseClient, admin: SupabaseClient | null, invoiceId: string): Promise<InvoiceHoursView | null> {
  const invoice = must(
    await db.from("invoices").select("id, job_id, status, xero_invoice_id, amount_paid").eq("id", invoiceId).maybeSingle(),
    "The invoice"
  ) as { id: string; job_id: string | null; status: string; xero_invoice_id: string | null; amount_paid: number | null } | null;
  if (!invoice) return null;
  const empty: InvoiceHoursView = {
    invoiceId,
    jobId: invoice.job_id,
    groups: [],
    unbilledHours: 0,
    billedHereHours: 0,
    billedElsewhereHours: 0,
    onPoHours: 0,
    defaults: null,
    // Part-paid counts as locked: rewriting the lines under a payment leaves
    // the customer's payment against a total that no longer exists.
    locked: invoice.status === "paid" || invoice.status === "cancelled" || Number(invoice.amount_paid ?? 0) > 0,
    // Already in Xero or already emailed: changing it is allowed (re-push
    // updates Xero), but only as a deliberate step — see applyInvoiceHours.
    outside: invoice.xero_invoice_id ? "xero" : invoice.status === "sent" || invoice.status === "overdue" ? "sent" : null,
  };
  if (!invoice.job_id) return empty;

  const entries = (await loadJobHours(db, [invoice.job_id])).get(invoice.job_id) ?? [];
  const onPo = entries.filter((e) => isOnPo(e));
  const mine = entries.filter((e) => !e.labour_line && !isOnPo(e) && (e.invoice_id == null || e.invoice_id === invoiceId));
  const elsewhere = entries.filter((e) => !mine.includes(e) && !onPo.includes(e));
  const groups = groupHours(mine).map((g) => ({
    ...g,
    billedHere: g.entryIds.every((id) => mine.find((e) => e.id === id)?.invoice_id === invoiceId),
  }));

  return {
    ...empty,
    groups,
    unbilledHours: totalHours(groupHours(mine.filter((e) => e.invoice_id == null))),
    billedHereHours: totalHours(groupHours(mine.filter((e) => e.invoice_id === invoiceId))),
    billedElsewhereHours: totalHours(groupHours(elsewhere)),
    onPoHours: totalHours(groupHours(onPo)),
    defaults: admin && groups.length ? await loadRateDefaults(admin, invoice.job_id, groups) : null,
  };
}

export type ApplyHoursResult =
  | { ok: true; lines: number; entries: number; hours: number; subtotal: number; tax: number; total: number }
  | { ok: false; status: number; error: string; code?: "confirm_outside" };

/**
 * Price the job's hours and write them onto the invoice, in one transaction.
 * The groups are rebuilt here from the database — the browser sends only the
 * rates, never which entries to bill.
 */
export async function applyInvoiceHours(
  db: SupabaseClient,
  invoiceId: string,
  choice: RateChoice,
  /** The office confirmed it will push to Xero again / resend (audit, 15 Nov 2026). */
  confirmOutside = false
): Promise<ApplyHoursResult> {
  const view = await loadInvoiceHours(db, null, invoiceId).catch((e: Error) => ({ error: e.message }) as const);
  if (!view) return { ok: false, status: 404, error: "Invoice not found." };
  if ("error" in view) return { ok: false, status: 500, error: view.error };
  if (!view.jobId) return { ok: false, status: 400, error: "This invoice is not linked to a job, so it has no hours to bill." };
  if (view.locked) return { ok: false, status: 400, error: "This invoice is paid, part-paid or cancelled, so its lines can no longer change. Bill these hours on a new invoice." };
  if (view.outside && !confirmOutside) {
    return {
      ok: false,
      status: 409,
      code: "confirm_outside",
      error:
        view.outside === "xero"
          ? "This invoice is already in Xero. Adding hours changes its total here only — you'd need to push it to Xero again (and resend it if the customer has it)."
          : "This invoice has already been emailed to the customer. Adding hours changes its total — you'd need to resend it.",
    };
  }

  const built = buildHourLines(view.groups, choice);
  if (!built.ok) return { ok: false, status: 400, error: built.error };

  const { data, error } = await db.rpc("apply_invoice_hours", { p_invoice_id: invoiceId, p_lines: built.lines as any });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "22023" || error.code === "P0002" ? 400 : 500;
    return { ok: false, status, error: error.message };
  }
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    lines: Number(r.lines ?? 0),
    entries: Number(r.entries ?? 0),
    hours: totalHours(view.groups),
    subtotal: Number(r.subtotal ?? 0),
    tax: Number(r.tax ?? 0),
    total: Number(r.total ?? 0),
  };
}

/**
 * Hours on the invoice's job not yet billed anywhere — what "unpriced hours"
 * means on the invoice screen. 0 for an invoice with no job. Used to stop an
 * invoice reaching the customer or Xero with work left off it, unless the
 * office says so (audit, 15 Nov 2026: that check lived only in the browser).
 */
export async function unpricedHoursOn(db: SupabaseClient, invoiceId: string): Promise<number> {
  const view = await loadInvoiceHours(db, null, invoiceId);
  return view?.jobId ? view.unbilledHours : 0;
}

export function unpricedRefusal(hours: number, action: "send" | "push") {
  return {
    error: `${hours.toFixed(2)}h on this job aren't on this invoice yet. Use "Apply hourly rate" to bill them, or confirm you want to ${action === "send" ? "send" : "push"} it without them.`,
    code: "unpriced_hours" as const,
    hours,
  };
}
