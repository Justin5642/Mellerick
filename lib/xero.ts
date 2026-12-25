import { XeroClient, Invoice } from "xero-node";
import { recordInvoiceEvent } from "@/lib/invoice-events";
import { createAdminClient } from "@/lib/supabase/admin";
// The OAuth token tables are read and written ONLY through the service role.
// Migration 0075 revokes the token columns from every signed-in user, so an
// office account or an XSS on the dashboard cannot lift the refresh token.
// Every caller of this module is already authorised by its route — admin,
// office/admin, a job-scoped check, or the cron secret — so this is a read of
// the org's single connection on behalf of someone allowed to use it. The
// client a caller passes in is still used for everything else (jobs,
// invoices), so those writes keep running under the caller's own RLS.
function tokenClient() {
  return createAdminClient();
}


/**
 * Turns a thrown xero-node error into the message Xero actually gave us.
 * The useful detail lives in the response body, NOT in `err.message` (usually
 * a bare "HTTP request failed"). Two wrinkles this handles:
 *  - xero-node (v18) often throws a value whose detail is only reachable by
 *    stringifying it (String(err) is JSON like {"response":{"body":{...}},
 *    "body":{...}}) -- `err.response.body` reads back undefined. Confirmed
 *    against the live connection.
 *  - Validation failures put per-line reasons in
 *    body.Elements[].ValidationErrors[].Message (e.g. archived account code,
 *    missing due date), while auth/other failures use a top-level Title/
 *    Message + Detail. We check both.
 * Falls back to err.message.
 */
export function describeXeroError(err: any): string {
  const bodies: any[] = [];
  const pushBody = (b: any) => {
    if (b) bodies.push(typeof b === "string" ? safeParse(b) : b);
  };

  pushBody(err?.response?.body);
  pushBody(err?.body);

  const asString = typeof err === "string" ? err : typeof err?.toString === "function" ? err.toString() : "";
  if (asString.startsWith("{")) {
    const parsed = safeParse(asString);
    pushBody(parsed?.response?.body);
    pushBody(parsed?.body);
  }

  for (const body of bodies) {
    if (!body) continue;
    const validationMessages: string[] = (body.Elements ?? [])
      .flatMap((el: any) => el.ValidationErrors ?? [])
      .map((ve: any) => ve.Message)
      .filter(Boolean);
    if (validationMessages.length > 0) return [...new Set(validationMessages)].join("; ");
    const headline = body.Message ?? body.Title;
    if (headline) return body.Detail && body.Detail !== headline ? `${headline}: ${body.Detail}` : headline;
  }
  return err?.message ?? "Unknown Xero error";
}

function safeParse(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// Read scopes for the analytics mirror (lib/xero-analytics.ts) sit beside the
// original contacts + invoices pair. They are the granular names Xero issues to
// apps created after 2 Mar 2026 (the broad accounting.transactions /
// accounting.reports.read are retired for those apps). payroll.*.read (0101):
// Staff -> Import from Xero reads pay rates and leave; READ-ONLY, the app never
// changes payroll. A scope only takes effect when Xero is RECONNECTED — the
// existing connection keeps the scopes it was granted, so changing this list
// breaks nothing until someone clicks Connect.
export const XERO_SCOPES = [
  "openid",
  "profile",
  "email",
  "accounting.contacts",
  "accounting.invoices",
  "accounting.payments.read",
  "accounting.reports.profitandloss.read",
  "payroll.employees.read",
  "payroll.settings.read",
  // Hours gap report (migration 0145 — a draft, not applied yet). Granted only
  // when Xero is reconnected; payroll's own check (PAYROLL_SCOPES) doesn't
  // require them, so the leave sync keeps working until then. Scope names as
  // Xero documents them for Payroll AU — not yet confirmed against a live
  // connection.
  "payroll.timesheets.read",
  "payroll.payruns.read",
  "payroll.payslip.read",
  "offline_access",
];

/**
 * `state` is the OAuth CSRF value for a connect flow: the auth route passes the
 * one it just issued (so it goes in the consent URL), the callback passes the
 * one it just verified against the cookie. xero-node checks the callback's
 * state against config.state itself and throws "checks.state argument is
 * missing" if it was never told — which is how every reconnect failed from
 * October to 15 Nov 2026 while the old token quietly stayed in place.
 */
export function getXeroClient(state?: string) {
  return new XeroClient({
    ...(state ? { state } : {}),
    clientId: process.env.XERO_CLIENT_ID!,
    clientSecret: process.env.XERO_CLIENT_SECRET!,
    redirectUris: [process.env.XERO_REDIRECT_URI!],
    scopes: XERO_SCOPES,
    httpTimeout: 30000,
  });
}

/**
 * Returns an authenticated Xero client for the single connected org,
 * refreshing (and persisting) the access token if it's expired. Throws if
 * Xero isn't connected -- callers that need to distinguish "not connected"
 * from a real error should check `xero_tokens` themselves first.
 *
 * Accepts an optional Supabase client so callers without a browser session
 * (e.g. a cron job using the service-role client) can reuse the same logic.
 * Same shared-refresh-logic shape as lib/google.ts's getGoogleCalendarClient,
 * previously duplicated three times (push-invoice, push-expense, and now
 * poll-invoices would have made a fourth) -- consolidated here instead.
 */
export async function getRefreshedXero(supabaseClient?: any) {
  const supabase = supabaseClient ?? (await (await import("@/lib/supabase/server")).createClient());
  const { data: tokenRow } = await tokenClient().from("xero_tokens").select("*").single();
  if (!tokenRow) throw new Error("Xero not connected");

  const xero = getXeroClient();
  xero.setTokenSet({
    access_token: tokenRow.access_token,
    refresh_token: tokenRow.refresh_token,
    expires_in: Math.floor((new Date(tokenRow.token_expiry).getTime() - Date.now()) / 1000),
  });

  if (new Date(tokenRow.token_expiry) < new Date()) {
    // xero-node's refreshToken() reaches into this.openIdClient directly
    // without lazily creating it (unlike buildConsentUrl, which does) --
    // skipping initialize() throws "Cannot read properties of undefined
    // (reading 'refresh')" the moment a token has actually expired. Confirmed
    // by reproducing it directly against the live Xero connection.
    await xero.initialize();
    const newTokenSet = await xero.refreshToken();
    // XERO ROTATES THE REFRESH TOKEN ON EVERY REFRESH, and the previous one is
    // dead the moment this call returns. Discarding the result meant a refused
    // write left the database holding a refresh token Xero has already
    // invalidated — the integration is then permanently broken and the only fix
    // is reconnecting by hand. Same shape as the OAuth token-swap defect this
    // campaign opened on, one layer down.
    const { error: persistError } = await tokenClient()
      .from("xero_tokens")
      .update({
        access_token: newTokenSet.access_token!,
        refresh_token: newTokenSet.refresh_token!,
        token_expiry: new Date(Date.now() + (newTokenSet.expires_in as number) * 1000).toISOString(),
      })
      .eq("id", tokenRow.id);
    if (persistError) {
      throw new Error(
        `Xero token refreshed but could not be saved (${persistError.message}). ` +
          `The stored refresh token is now the invalidated one — reconnect Xero.`
      );
    }
  }

  return {
    xero,
    tenantId: tokenRow.tenant_id as string,
    defaultExpenseAccountCode: tokenRow.default_expense_account_code as string | null,
    defaultSalesAccountCode: tokenRow.default_sales_account_code as string | null,
  };
}

/**
 * Pulls payment status back from Xero for every locally-tracked invoice
 * that's been pushed (has a xero_invoice_id) and isn't already resolved
 * (still 'sent' or 'overdue') -- the reverse half of the one-way push in
 * /api/xero/push-invoice. Without this, an invoice paid directly in Xero
 * (bank feed reconciliation, manual entry, etc) never reflects as paid here,
 * so Reports' "Total Outstanding"/"Total Overdue" figures silently go stale.
 *
 * Also flips 'sent' -> 'overdue' locally once due_date has passed and the
 * invoice still isn't paid -- nothing else in the app currently sets that
 * status, so Reports' overdue bucket has effectively never been populated
 * until now.
 *
 * Shared by the cron-driven poll route and the Settings page's manual
 * "Sync now" button, same pattern as pollGoogleCalendarChanges.
 */
export async function pollXeroInvoicePayments(supabase: any) {
  const { data: tokenRow } = await tokenClient().from("xero_tokens").select("*").single();
  if (!tokenRow) return { skipped: true, reason: "Xero not connected" };

  const { data: candidates, error: candidatesError } = await supabase
    .from("invoices")
    .select("id, xero_invoice_id, status, due_date, total, amount_paid")
    .in("status", ["sent", "overdue"])
    .not("xero_invoice_id", "is", null);
  // A failed read is NOT "nothing to reconcile" (18 Dec 2026 cron audit): it
  // used to fall into the branch below and stamp "Last synced" as fresh when no
  // invoice had been checked. Throwing leaves the watermark alone and lets the
  // route report the failure.
  if (candidatesError) throw new Error(`invoice read failed — ${candidatesError.message}`);

  if (!candidates || candidates.length === 0) {
    // Nothing to reconcile, so nothing is lost if this write is refused — but
    // an unchecked one means the watermark silently stops advancing and every
    // later run re-scans from the same point forever.
    const { error } = await tokenClient()
      .from("xero_tokens")
      .update({ xero_invoice_last_synced_at: new Date().toISOString() })
      .eq("id", tokenRow.id);
    return { markedPaid: 0, markedOverdue: 0, checked: 0, failed: error ? [`watermark: ${error.message}`] : [] };
  }

  const { xero, tenantId } = await getRefreshedXero(supabase);

  const byXeroId = new Map<string, any>(candidates.map((inv: any) => [inv.xero_invoice_id as string, inv]));
  const allIds = Array.from(byXeroId.keys());

  let markedPaid = 0;
  let markedOverdue = 0;
  // Collected rather than thrown: one refused invoice must not abandon the rest
  // of the page, but it must stop the watermark advancing past it.
  const failed: string[] = [];
  const today = new Date().toISOString().slice(0, 10);

  // Xero's getInvoices accepts a batch of IDs per call -- chunk to stay well
  // under any practical URL/query-size limit rather than one call per invoice.
  const CHUNK_SIZE = 100;
  for (let i = 0; i < allIds.length; i += CHUNK_SIZE) {
    const chunk = allIds.slice(i, i + CHUNK_SIZE);
    const response = await xero.accountingApi.getInvoices(
      tenantId,
      undefined, undefined, undefined,
      chunk as any
    );
    const xeroInvoices = response.body.invoices ?? [];

    for (const xInv of xeroInvoices) {
      const local = byXeroId.get(xInv.invoiceID as string);
      if (!local) continue;

      const fullyPaid = xInv.status === Invoice.StatusEnum.PAID || (xInv.amountDue !== undefined && Number(xInv.amountDue) <= 0);

      if (fullyPaid) {
        const { error } = await supabase
          .from("invoices")
          .update({
            status: "paid",
            amount_paid: Number(xInv.amountPaid ?? local.total),
            paid_at: xInv.fullyPaidOnDate ?? new Date().toISOString(),
          })
          .eq("id", local.id);
        if (error) failed.push(`${local.id}: ${error.message}`);
        else {
          markedPaid++;
          // The invoice log (0127, drafted): once, when it turns paid. Never fails the poll.
          if (local.status !== "paid") {
            await recordInvoiceEvent(
              supabase,
              local.id,
              "paid_in_xero",
              { amount_paid: Number(xInv.amountPaid ?? local.total) },
              xInv.fullyPaidOnDate ? new Date(xInv.fullyPaidOnDate as any).toISOString() : undefined
            );
          }
        }
        continue;
      }

      // Still unpaid in Xero -- keep local status current with due_date, and
      // record any PART-payment so "Owed to us" shows the real balance (it
      // used to show the full total until the last cent landed).
      const isOverdue = local.due_date && local.due_date < today;
      const update: Record<string, unknown> = {};
      if (isOverdue && local.status !== "overdue") update.status = "overdue";
      // Due date was pushed out / corrected in Xero -- move back to "sent".
      else if (!isOverdue && local.status === "overdue") update.status = "sent";
      const xeroPaid = Number(xInv.amountPaid ?? 0);
      if (xeroPaid !== Number(local.amount_paid ?? 0)) update.amount_paid = xeroPaid;
      if (Object.keys(update).length > 0) {
        const { error } = await supabase.from("invoices").update(update).eq("id", local.id);
        if (error) failed.push(`${local.id}: ${error.message}`);
        else if (update.status === "overdue") markedOverdue++;
      }
    }
  }

  // THE WATERMARK ONLY MOVES PAST WORK THAT ACTUALLY HAPPENED.
  //
  // This timestamp is what stops the next run re-examining these invoices. It
  // used to be written unconditionally, while the status updates above were
  // discarded — so an invoice whose "paid" write was refused was skipped from
  // then on, permanently, and stayed "sent" in the app while Xero had it paid.
  // Someone chases a customer who has already paid.
  //
  // Holding the watermark back re-checks a handful of already-correct invoices
  // on the next run, which costs one extra API page. That is the cheaper error.
  if (failed.length === 0) {
    const { error } = await tokenClient()
      .from("xero_tokens")
      .update({ xero_invoice_last_synced_at: new Date().toISOString() })
      .eq("id", tokenRow.id);
    if (error) failed.push(`watermark: ${error.message}`);
  }

  return { markedPaid, markedOverdue, checked: allIds.length, failed };
}
