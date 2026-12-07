import type { SupabaseClient } from "@supabase/supabase-js";
import { CREDIT_NOTE_COLUMNS, isMissingCreditNotes, type CreditNoteRow } from "@/lib/credit-notes";

// Reading credit notes (0139, a draft until applied) — browser or server, as
// the signed-in user (office/admin only by RLS). No PDF code here, so client
// components can import it.

/** Credit notes on some invoices — a missing table reads as none. */
export async function loadCreditsForInvoices(supabase: Pick<SupabaseClient, "from">, invoiceIds: string[]): Promise<CreditNoteRow[] | null> {
  if (invoiceIds.length === 0) return [];
  const out: CreditNoteRow[] = [];
  for (let i = 0; i < invoiceIds.length; i += 100) {
    const { data, error } = await supabase
      .from("invoice_credit_notes")
      .select(CREDIT_NOTE_COLUMNS)
      .in("invoice_id", invoiceIds.slice(i, i + 100))
      .order("credit_number", { ascending: false });
    if (error) {
      if (isMissingCreditNotes(error)) return null;
      console.error("credit notes read failed:", error.code ?? error);
      return null;
    }
    out.push(...((data ?? []) as unknown as CreditNoteRow[]));
  }
  return out;
}

/** Live credits ex GST by invoice id — for poInvoiceState's `credited`. */
export function creditedByInvoice(credits: CreditNoteRow[] | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of credits ?? []) {
    if (c.status === "void") continue;
    m.set(c.invoice_id, Math.round(((m.get(c.invoice_id) ?? 0) + Number(c.subtotal)) * 100) / 100);
  }
  return m;
}

/** Invoice refs with each one's live credits (ex GST) set as `credited`. */
export function withCredited<T extends { id: string }>(refs: T[], credits: CreditNoteRow[] | null): (T & { credited: number })[] {
  const by = creditedByInvoice(credits);
  return refs.map((r) => ({ ...r, credited: by.get(r.id) ?? 0 }));
}

/** Read the credits for these invoice refs and attach them. A failed read leaves them at 0. */
export async function attachCredits<T extends { id: string }>(
  supabase: Pick<SupabaseClient, "from">,
  refs: T[]
): Promise<(T & { credited: number })[]> {
  const credits = await loadCreditsForInvoices(supabase, refs.map((r) => r.id)).catch(() => null);
  return withCredited(refs, credits);
}
