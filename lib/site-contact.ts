// A job's supervisor / site contact (jobs.site_contact_name / _phone, 0130 — draft, not applied yet).
// Emma, 1 Dec 2026: Luxton jobs come with a supervisor; the office records it
// on New Job, and a new invoice for the job takes the name as its Contact /
// supervisor (0127, printed as "Attn:").

export const SITE_CONTACT_NAME_MAX = 200;
export const SITE_CONTACT_PHONE_MAX = 50;

/** Trimmed, length-capped, blank → null. */
export function normalizeSiteContact(name: string | null | undefined, phone: string | null | undefined) {
  const n = (name ?? "").trim().slice(0, SITE_CONTACT_NAME_MAX);
  const p = (phone ?? "").trim().slice(0, SITE_CONTACT_PHONE_MAX);
  return { site_contact_name: n || null, site_contact_phone: p || null };
}

/** A database without 0130: the columns aren't there. */
export function isMissingSiteContactColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code !== "42703" && error.code !== "PGRST204") return false;
  return /site_contact_(name|phone)/.test(error.message ?? "");
}

/** A `tel:` link for a typed phone number, or null. */
export function telHref(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/[^\d+]/g, "");
  return digits.length >= 6 ? `tel:${digits}` : null;
}
