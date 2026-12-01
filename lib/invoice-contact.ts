/**
 * Invoice contact / supervisor and the site of a manual invoice (0127, drafted).
 * Pure rules for the New and Edit Invoice forms.
 */

export const CONTACT_NAME_MAX = 200;

/** Trimmed, ≤ 200, or null when blank. */
export function normalizeContactName(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().replace(/\s+/g, " ");
  return v ? v.slice(0, CONTACT_NAME_MAX) : null;
}

/** 42703 / PGRST204 naming contact_name or site_id: 0127 isn't applied. */
export function isMissingInvoiceContactColumn(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code !== "42703" && error.code !== "PGRST204") return false;
  const msg = error.message ?? "";
  return msg.includes("contact_name") || msg.includes("site_id");
}

/**
 * The 0127 columns to add to an invoice insert / update. Only sent when the
 * database has them (the form found out by reading), and the site only for
 * an invoice with no job — a job's invoice prints the job's site.
 */
export function invoiceContactColumns(input: {
  columnsPresent: boolean;
  contactName: string | null | undefined;
  siteId: string | null | undefined;
  jobId: string | null | undefined;
}): { contact_name?: string | null; site_id?: string | null } {
  if (!input.columnsPresent) return {};
  return {
    contact_name: normalizeContactName(input.contactName),
    site_id: input.jobId ? null : input.siteId || null,
  };
}

/** Strip the 0127 columns (the retry after the database refused them). */
export function withoutContactColumns<T extends Record<string, unknown>>(row: T): Omit<T, "contact_name" | "site_id"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { contact_name, site_id, ...rest } = row;
  return rest;
}
