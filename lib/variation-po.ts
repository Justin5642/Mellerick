// The builder's PO number for a variation (0140, a draft until applied;
// Justin's notebook, 8 Dec 2026: "a variation PO number from the builder").
// Office/admin set it on the Variations tab (a trigger ignores anyone else);
// invoicing the job's variations then uses it as the invoice's Customer PO.
// No money.

export const VARIATION_PO_MAX = 60;

/** The trimmed number, or null for none. Over 60 characters is refused. */
export function cleanVariationPo(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const v = raw.trim();
  if (v.length > VARIATION_PO_MAX) return { ok: false, error: `Keep the PO number under ${VARIATION_PO_MAX} characters.` };
  return { ok: true, value: v || null };
}

/**
 * The Customer PO for an invoice of these variations: their builder PO when
 * every one that has one agrees (and at least one does), else null — the
 * job's own PO stays.
 */
export function variationsCustomerPo(variations: readonly { builder_po_number?: string | null }[]): string | null {
  const numbers = new Set(variations.map((v) => v.builder_po_number?.trim()).filter((v): v is string => !!v));
  return numbers.size === 1 ? [...numbers][0] : null;
}

/** 0140 not applied: job_variations has no builder_po_number. */
export function isMissingVariationPoColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204") && /builder_po_number/.test(error.message ?? "");
}
