import type { SupabaseClient } from "@supabase/supabase-js";
import { invoiceJobSite, siteLines, type JobSite, type JobSiteParts } from "@/lib/job-site";

/**
 * The site printed on an invoice. A manual invoice (no job) may carry its own
 * site (invoices.site_id, 0127 — drafted); it wins when set. Otherwise the job's site,
 * else the quote's — lib/job-site.ts, unchanged.
 */
export function invoiceSiteWithOwn(
  invoice: Parameters<typeof invoiceJobSite>[0],
  ownSite: JobSiteParts | null
): JobSite | null {
  const fromJob = invoiceJobSite(invoice);
  const own = siteLines(ownSite);
  if (own.length === 0) return fromJob;
  return { jobNumber: fromJob?.jobNumber ?? null, lines: own };
}

/**
 * Reads the invoice's own site with its own small query, so the documents'
 * big select never names `site_id` (a database without 0127 would refuse the
 * whole select). `invoice.site_id` is only present when the column exists
 * (`select *`). Any failure → the job / quote site, never a broken document.
 */
export async function loadInvoiceSite(
  supabase: SupabaseClient,
  invoice: Parameters<typeof invoiceJobSite>[0] & { site_id?: string | null }
): Promise<JobSite | null> {
  const siteId = invoice.site_id;
  if (!siteId) return invoiceJobSite(invoice);
  try {
    const { data, error } = await supabase
      .from("sites")
      .select("name, address_line1, address_line2, suburb, state, postcode")
      .eq("id", siteId)
      .maybeSingle();
    if (error) {
      console.error("invoice site read failed:", error.code ?? error);
      return invoiceJobSite(invoice);
    }
    return invoiceSiteWithOwn(invoice, (data as JobSiteParts | null) ?? null);
  } catch (err) {
    console.error("invoice site read failed:", err);
    return invoiceJobSite(invoice);
  }
}
