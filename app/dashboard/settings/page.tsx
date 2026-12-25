import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle2, XCircle, ExternalLink, CalendarDays, Wrench, Layers, Truck, AlertTriangle, ClipboardList, Hammer } from "lucide-react";
import Link from "next/link";
import { XeroExpenseAccountCode } from "@/components/settings/xero-expense-account-code";
import { XeroSalesAccountCode } from "@/components/settings/xero-sales-account-code";
import { XeroInvoiceSyncButton } from "@/components/settings/xero-invoice-sync-button";
import { formatDateTime } from "@/lib/date";
import { EmailTestButton } from "@/components/settings/email-test-button";
import { CartageMarginSetting } from "@/components/settings/cartage-margin";
import { getFromAddress, getReplyTo } from "@/lib/resend";
import { getViewer } from "@/lib/auth/viewer";
import { AdminLinkButton } from "@/components/ui/admin-link-button";
import { ADMIN_ONLY_HINT } from "@/lib/admin-only";
import { loadLeaveTypeAudience } from "@/lib/staff-leave-data";
import { LeaveVisibilitySetting } from "@/components/settings/leave-visibility-setting";
import { GmailInvoiceSetting } from "@/components/settings/gmail-invoice-setting";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ xero?: string; google?: string }> }) {
  const params = await searchParams;
  const supabase = await createClient();
  const [{ data: xeroToken }, { data: googleToken }, leaveAudience, viewer, gmailState] = await Promise.all([
    supabase.from("xero_tokens").select("tenant_name, updated_at, default_expense_account_code, default_sales_account_code, xero_invoice_last_synced_at").single(),
    supabase.from("google_tokens").select("google_email, updated_at, calendar_last_synced_at").single(),
    loadLeaveTypeAudience(supabase),
    getViewer(),
    // 0124, drafted — null before it is applied (the read errors) or for anyone RLS hides it from.
    supabase.from("gmail_invoice_settings").select("label_name, gmail_allowed, last_poll_at, last_error").eq("id", true).maybeSingle(),
  ]);

  // Connecting Google / Xero, disconnecting and the test email are admin only
  // (their routes are requireAdmin): office sees them disabled, "Admin only".
  const isAdmin = viewer?.profile?.role === "admin";
  const isConnected = !!xeroToken;
  const justConnected = params.xero === "connected";
  const hasError = params.xero === "error" || params.xero === "state_mismatch";

  const isGoogleConnected = !!googleToken;
  const googleJustConnected = params.google === "connected";
  const googleJustDisconnected = params.google === "disconnected";
  const googleHasError = params.google === "error";

  const emailConfigured = !!process.env.RESEND_API_KEY;
  const usingSharedDomain = !process.env.EMAIL_FROM;

  return (
    <div className="p-6 max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Settings</h1>
        <p className="text-slate-500 text-sm mt-1">Manage integrations and app configuration</p>
      </div>

      {justConnected && (
        <div className="flex items-center gap-3 bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          Xero connected successfully — you can now push invoices directly to Xero.
        </div>
      )}

      {hasError && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3 text-sm">
          <XCircle className="w-4 h-4 flex-shrink-0" />
          {params.xero === "state_mismatch"
            ? "Xero connection didn't finish — the sign-in link expired or was opened in a different browser. Click Reconnect and finish in the same window."
            : isConnected
              ? "Reconnecting Xero failed, so the earlier connection is still the one in use (invoices keep working, but it may not have payroll access). Please try again."
              : "Xero connection failed. Please try again."}
        </div>
      )}

      {googleJustConnected && (
        <div className="flex items-center gap-3 bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          Google Calendar connected — scheduled jobs will now sync automatically.
        </div>
      )}

      {googleJustDisconnected && (
        <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 text-slate-700 rounded-lg px-4 py-3 text-sm">
          <XCircle className="w-4 h-4 flex-shrink-0" />
          Google Calendar disconnected. Jobs will no longer sync.
        </div>
      )}

      {googleHasError && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3 text-sm">
          <XCircle className="w-4 h-4 flex-shrink-0" />
          Google Calendar connection failed. Please try again.
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Email (Quotes &amp; Invoices)</CardTitle>
              <CardDescription className="mt-1">
                Sends quote/invoice PDFs directly to customers via email
              </CardDescription>
            </div>
            {emailConfigured ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-green-700 bg-green-100 px-2.5 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" /> Configured
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                <XCircle className="w-3.5 h-3.5" /> Not configured
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {emailConfigured ? (
            usingSharedDomain ? (
              <p className="text-sm text-orange-600">
                Using Resend's shared test domain — emails will only deliver to your own Resend account address. Set{" "}
                <code className="bg-slate-100 px-1 rounded">EMAIL_FROM</code> to an address on a verified domain to send to real customers.
              </p>
            ) : (
              <p className="text-sm text-slate-500">Sending live from a verified domain. Ready to email customers.</p>
            )
          ) : (
            <p className="text-sm text-slate-500">
              Add a <code className="bg-slate-100 px-1 rounded">RESEND_API_KEY</code> environment variable in Vercel to enable emailing quotes and invoices.
            </p>
          )}
          {emailConfigured && (
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-slate-500">Sent from</dt>
                <dd className="font-medium text-slate-800 break-all">{getFromAddress()}</dd>
                <dt className="text-slate-500">Replies go to</dt>
                <dd className="font-medium text-slate-800 break-all">{getReplyTo().join(", ")}</dd>
              </dl>
              <p className="text-xs text-slate-400">
                Change these in Vercel: <code className="bg-slate-100 px-1 rounded">EMAIL_FROM</code> and{" "}
                <code className="bg-slate-100 px-1 rounded">EMAIL_REPLY_TO</code>, then redeploy.
              </p>
              {isAdmin ? (
                <EmailTestButton />
              ) : (
                <span title={ADMIN_ONLY_HINT} className="inline-flex">
                  <Button variant="outline" size="sm" disabled aria-label={`Send test invoice — ${ADMIN_ONLY_HINT}`}>Send test invoice</Button>
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CalendarDays className="w-4 h-4" />
            Leave on the schedule
          </CardTitle>
          <CardDescription className="mt-1">
            Staff leave from Staff → Cost &amp; Leave (and the Xero Payroll import) shows on the schedule as a block on
            those days, and bookings on them are flagged &ldquo;Needs reassigning&rdquo;.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LeaveVisibilitySetting
            initial={leaveAudience.audience}
            available={leaveAudience.available}
            canEdit={viewer?.profile?.role === "admin"}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-blue-600" />
                Google (Calendar and Gmail)
              </CardTitle>
              <CardDescription className="mt-1">
                Syncs scheduled jobs to Google Calendar, and reads supplier invoices from one Gmail label
              </CardDescription>
            </div>
            {isGoogleConnected ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-green-700 bg-green-100 px-2.5 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" /> Connected
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                <XCircle className="w-3.5 h-3.5" /> Not connected
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isGoogleConnected ? (
            <div className="space-y-2 text-sm text-slate-600">
              <p>Connected as: <span className="font-medium text-slate-900">{googleToken.google_email}</span></p>
              <p className="text-xs text-slate-400">
                Bookings are sent to Google Calendar. Changes made in Calendar aren&apos;t brought back — the schedule in the app is the one to change.
              </p>
              <div className="flex gap-3">
                <AdminLinkButton allowed={isAdmin} href="/api/google/auth" variant="outline" size="sm" className="gap-2">
                  <ExternalLink className="w-3.5 h-3.5" /> Reconnect
                </AdminLinkButton>
                {isAdmin ? (
                  <form action="/api/google/disconnect" method="POST">
                    <Button variant="outline" size="sm" type="submit" className="text-red-600 hover:text-red-700">
                      Disconnect
                    </Button>
                  </form>
                ) : (
                  <span title={ADMIN_ONLY_HINT} className="inline-flex">
                    <Button variant="outline" size="sm" disabled aria-label={`Disconnect — ${ADMIN_ONLY_HINT}`}>Disconnect</Button>
                  </span>
                )}
              </div>
              <GmailInvoiceSetting state={gmailState.error ? null : gmailState.data} viewerId={viewer?.user.id ?? null} />
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">
                Connect Google Calendar so scheduled jobs automatically appear as events — created, moved, and removed as jobs are scheduled, rescheduled, or completed. Drag or resize an event
                directly in Google Calendar and it'll sync back to the job too (via the periodic sync or the "Sync now" button). Connecting also lets the app read (never send or change) the supplier invoices in one Gmail label.
              </p>
              <AdminLinkButton allowed={isAdmin} href="/api/google/auth" className="gap-2">
                <ExternalLink className="w-4 h-4" /> Connect Google
              </AdminLinkButton>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-600" />
                Variation Types
              </CardTitle>
              <CardDescription className="mt-1">
                Preset rates for standard job variations (rock removal, spoil removal, etc) — controls what crew can
                auto-approve on site vs. what needs office pricing
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/variation-types">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Variation Types
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600" />
                Cost Centres
              </CardTitle>
              <CardDescription className="mt-1">
                The company&apos;s cost centres (Below Ground Drainage, Transport, Above Ground Plumbing, Civil) and the
                stages under each, which load straight onto a job&apos;s Purchase Order
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/cost-centre-templates">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Cost Centres
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600" />
              Job templates
            </CardTitle>
            <CardDescription className="mt-1">
              A builder&apos;s repeat job (e.g. a Luxton lot): customer, type, title, description and cost-centre split, ready to start a New Job from
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/job-templates">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Job Templates
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-blue-600" />
              Mistake categories
            </CardTitle>
            <CardDescription className="mt-1">The list the crew pick from when they log a mistake on a job</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/mistake-categories">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Mistake Categories
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Hammer className="w-4 h-4 text-blue-600" />
              Extra work materials
            </CardTitle>
            <CardDescription className="mt-1">The short list the crew pick from when they record materials used on extra work</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/extra-work-materials">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Extra Work Materials
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="w-4 h-4 text-blue-600" />
              Suppliers
            </CardTitle>
            <CardDescription className="mt-1">
              The supplier accounts the crew pick from when they raise a purchase order, copied from Xero every night. Pin the main ones to the top of the list
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <Link href="/dashboard/settings/suppliers">
            <Button variant="outline" className="gap-2">
              <ExternalLink className="w-4 h-4" /> Manage Suppliers
            </Button>
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="w-4 h-4 text-blue-600" />
              Truck loads
            </CardTitle>
            <CardDescription className="mt-1">
              Extra quarry product and spoil carted on a job are charged at the docket cost plus this margin, plus km at the truck&apos;s rate. Truck rates per tonne, m³ and km are set in Fleet → Hire setup.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <CartageMarginSetting />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <img src="https://www.xero.com/favicon.ico" alt="Xero" className="w-4 h-4" />
                Xero Accounting
              </CardTitle>
              <CardDescription className="mt-1">
                Push invoices directly to Xero, and automatically pull payment status back so invoices paid in Xero
                get marked paid here too
              </CardDescription>
            </div>
            {isConnected ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-green-700 bg-green-100 px-2.5 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" /> Connected
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                <XCircle className="w-3.5 h-3.5" /> Not connected
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isConnected ? (
            <div className="space-y-2 text-sm text-slate-600">
              <p>Connected to: <span className="font-medium text-slate-900">{xeroToken.tenant_name}</span></p>
              <p className="text-xs text-slate-400">
                {xeroToken.xero_invoice_last_synced_at
                  ? `Last pulled payment status from Xero: ${formatDateTime(xeroToken.xero_invoice_last_synced_at)}`
                  : "Payment status hasn't been pulled back from Xero yet."}
              </p>
              <div className="flex gap-3">
                <AdminLinkButton allowed={isAdmin} href="/api/xero/auth" variant="outline" size="sm" className="gap-2">
                  <ExternalLink className="w-3.5 h-3.5" /> Reconnect Xero
                </AdminLinkButton>
                <XeroInvoiceSyncButton />
              </div>
              <XeroSalesAccountCode initialValue={xeroToken.default_sales_account_code} />
              <XeroExpenseAccountCode initialValue={xeroToken.default_expense_account_code} />
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">
                Connect your Xero account to push invoices with one click. Customers will be automatically created as Xero contacts.
              </p>
              <AdminLinkButton allowed={isAdmin} href="/api/xero/auth" className="gap-2">
                <ExternalLink className="w-4 h-4" /> Connect Xero
              </AdminLinkButton>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
