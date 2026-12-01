import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import {
  describeInvoiceEvent,
  emailedDetail,
  invoiceLogSummary,
  recipientList,
  recordInvoiceEvent,
  toInvoiceEvents,
  type InvoiceEvent,
} from "@/lib/invoice-events";
import {
  invoiceContactColumns,
  isMissingInvoiceContactColumn,
  normalizeContactName,
  withoutContactColumns,
} from "@/lib/invoice-contact";
import { invoiceAttention } from "@/lib/customer-billing";
import { invoiceSiteWithOwn } from "@/lib/invoice-site";

// Invoices: contact / supervisor, a sent log, manual invoices (Justin,
// 1 Dec 2026; migration 0127, drafted).

const ev = (kind: string, detail: Record<string, unknown> = {}, at = "2026-11-28T04:15:00Z", who: string | null = "Emma"): InvoiceEvent => ({
  id: `${kind}-${at}`,
  invoice_id: "inv-1",
  kind,
  detail,
  created_at: at,
  actor_name: who,
});

describe("the invoice log in words", () => {
  it("says who it was sent to, with which files and whether the job report went", () => {
    const d = describeInvoiceEvent(
      ev("emailed", { to: ["builder@x.com"], attachments: ["invoice-42.pdf", "plans.pdf"], job_report: true, resent: false })
    );
    expect(d.title).toBe("Sent by email to builder@x.com");
    expect(d.lines).toEqual(["Attached: invoice-42.pdf, plans.pdf", "Job report and photos included"]);
    expect(d.when).toBe("Sat 28 Nov, 3:15 pm");
    expect(d.who).toBe("Emma");
  });

  it("tells a resend apart, and names edited fields", () => {
    expect(describeInvoiceEvent(ev("emailed", { to: ["a@b.com"], resent: true })).title).toBe("Resent by email to a@b.com");
    const edit = describeInvoiceEvent(ev("edited", { fields: ["contact", "due_date", "lines"] }));
    expect(edit.title).toBe("Edited");
    expect(edit.lines).toEqual(["Changed: contact / supervisor, due date, line items"]);
    expect(describeInvoiceEvent(ev("edited", { fields: ["cancelled"] })).title).toBe("Cancelled");
  });

  it("shows a manual invoice, Xero and payments", () => {
    expect(describeInvoiceEvent(ev("created", { manual: true })).title).toBe("Created (manual invoice)");
    expect(describeInvoiceEvent(ev("xero_pushed", { xero_number: "INV-0042" })).lines).toEqual(["Xero number INV-0042"]);
    const pay = describeInvoiceEvent(ev("payment_recorded", { amount: 120.5, paid_on: "2026-11-27", method: "bank_transfer" }));
    expect(pay.title).toBe("Payment recorded — $120.50");
    expect(pay.lines).toEqual(["paid 2026-11-27 · bank transfer"]);
    expect(describeInvoiceEvent(ev("paid_in_xero", { amount_paid: 11 })).title).toBe("Marked paid from Xero — $11.00");
  });

  it("gives a backfilled row no time, and says so", () => {
    const d = describeInvoiceEvent(ev("marked_sent", { backfilled: true }, "2026-11-01T00:00:00Z", null));
    expect(d.when).toBeNull();
    expect(d.lines).toEqual(["Recorded before the log began — exact time not known"]);
  });

  it("summarises an invoice for the job's Invoices tab", () => {
    const events = [
      ev("created", {}, "2026-11-20T00:00:00Z"),
      ev("emailed", { to: ["a@b.com"] }, "2026-11-21T00:00:00Z"),
      ev("emailed", { to: ["builder@x.com"] }, "2026-11-28T04:15:00Z"),
    ];
    expect(invoiceLogSummary(events, { status: "paid", xero_invoice_id: "x" })).toEqual([
      "Last sent Sat 28 Nov, 3:15 pm to builder@x.com (2 times)",
      "In Xero",
      "Paid",
    ]);
    expect(invoiceLogSummary([ev("created")], { status: "draft", xero_invoice_id: null })).toEqual(["Not sent yet"]);
    expect(invoiceLogSummary([ev("marked_sent", { backfilled: true })], { status: "sent" })).toEqual(["Sent (before the log began)"]);
  });

  it("reads rows with the actor's name embedded", () => {
    expect(
      toInvoiceEvents([{ id: "e", invoice_id: "i", kind: "created", detail: null, created_at: "t", profiles: { full_name: "Jo" } }])
    ).toEqual([{ id: "e", invoice_id: "i", kind: "created", detail: null, created_at: "t", actor_name: "Jo" }]);
  });

  it("keeps addresses and file names only", () => {
    expect(recipientList("a@b.com, c@d.com; nope")).toEqual(["a@b.com", "c@d.com"]);
    expect(emailedDetail({ to: "a@b.com", attachments: ["invoice-1.pdf"], jobReport: false, resent: true })).toEqual({
      to: ["a@b.com"],
      attachments: ["invoice-1.pdf"],
      job_report: false,
      resent: true,
    });
  });
});

describe("recordInvoiceEvent never fails what it records", () => {
  it("swallows a refusal, a throw and a missing table", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const refused = { from: () => ({ insert: async () => ({ error: { code: "42501" } }) }) };
    const thrown = { from: () => ({ insert: () => { throw new Error("boom"); } }) };
    const missing = { from: () => ({ insert: async () => ({ error: { code: "42P01" } }) }) };
    await expect(recordInvoiceEvent(refused as any, "i", "emailed")).resolves.toBeUndefined();
    await expect(recordInvoiceEvent(thrown as any, "i", "emailed")).resolves.toBeUndefined();
    const before = err.mock.calls.length;
    await recordInvoiceEvent(missing as any, "i", "emailed");
    expect(err.mock.calls.length).toBe(before); // silent before 0127
    err.mockRestore();
  });
});

describe("contact / supervisor and a manual invoice's site", () => {
  it("prints the typed contact as Attn:, else the customer's", () => {
    const c = { name: "Simon", company: "Landart" };
    expect(invoiceAttention(c, "  Sam  Supervisor ")).toBe("Sam  Supervisor".trim());
    expect(invoiceAttention(c, "")).toBe("Simon");
    expect(invoiceAttention({ name: "Simon" }, null)).toBeNull();
  });

  it("sends the columns only when the database has them, and the site only with no job", () => {
    expect(invoiceContactColumns({ columnsPresent: false, contactName: "Sam", siteId: "s", jobId: null })).toEqual({});
    expect(invoiceContactColumns({ columnsPresent: true, contactName: "  Sam ", siteId: "s", jobId: null })).toEqual({
      contact_name: "Sam",
      site_id: "s",
    });
    expect(invoiceContactColumns({ columnsPresent: true, contactName: "", siteId: "s", jobId: "j" })).toEqual({
      contact_name: null,
      site_id: null,
    });
    expect(normalizeContactName("x".repeat(250))).toHaveLength(200);
    expect(withoutContactColumns({ title: "t", contact_name: "a", site_id: "b" })).toEqual({ title: "t" });
    expect(isMissingInvoiceContactColumn({ code: "PGRST204", message: "Could not find the 'contact_name' column" })).toBe(true);
    expect(isMissingInvoiceContactColumn({ code: "42703", message: "column jobs.x does not exist" })).toBe(false);
  });

  it("prints the invoice's own site over the job's", () => {
    const inv = { jobs: { job_number: 7, sites: { address_line1: "1 Job St", suburb: "Epping" } } };
    expect(invoiceSiteWithOwn(inv, { address_line1: "9 Own Rd", suburb: "Mernda" })).toEqual({ jobNumber: 7, lines: ["9 Own Rd", "Mernda"] });
    expect(invoiceSiteWithOwn(inv, null)).toEqual({ jobNumber: 7, lines: ["1 Job St", "Epping"] });
    expect(invoiceSiteWithOwn({}, null)).toBeNull();
  });
});

// ---------------------------------------------------------------- routes
const requireOfficeOrAdmin = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => requireOfficeOrAdmin(...a) }));

const inserts: { table: string; payload: any }[] = [];
let answers: Record<string, { data: unknown; error: unknown; count?: number }> = {};
function client() {
  return {
    from(table: string) {
      let op = "select";
      const answer = () => answers[`${table}:${op}`] ?? answers[table] ?? { data: null, error: null };
      const q: any = {
        select: () => q,
        insert: (p: unknown) => ((op = "insert"), inserts.push({ table, payload: p }), q),
        delete: () => ((op = "delete"), q),
        eq: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => answer(),
        single: async () => answer(),
        then: (res: (v: unknown) => void) => res(answer()),
      };
      return q;
    },
  };
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => client() }));

import { POST as postPayment } from "@/app/api/invoices/[id]/payments/route";
import { DELETE as deletePayment } from "@/app/api/invoices/[id]/payments/[paymentId]/route";

const req = (method: string, body?: unknown) =>
  new NextRequest("https://app.test/api/invoices/inv-1/payments", {
    method,
    headers: { authorization: "Bearer tok" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  inserts.length = 0;
  answers = {};
  requireOfficeOrAdmin.mockReset();
  requireOfficeOrAdmin.mockResolvedValue({ ok: true, userId: "u1", role: "office" });
});

describe("payments write the log, as the caller", () => {
  it("logs a recorded payment with its amount", async () => {
    answers = {
      invoices: { data: { id: "inv-1", total: 110, amount_paid: 0, xero_invoice_id: null, status: "sent" }, error: null },
      "invoice_payments:insert": { data: { id: "p1", amount: 50, paid_on: "2026-11-30", method: "cash" }, error: null },
    };
    const res = await postPayment(req("POST", { amount: 50, paid_on: "2026-11-30", method: "cash" }), { params: Promise.resolve({ id: "inv-1" }) });
    expect(res.status).toBe(200);
    const log = inserts.find((i) => i.table === "invoice_events");
    expect(log?.payload).toMatchObject({ invoice_id: "inv-1", kind: "payment_recorded", detail: { amount: 50, payment_id: "p1" } });
    // Who and when are the database's (0127's stamp trigger), never sent.
    expect(log?.payload.actor_id).toBeUndefined();
  });

  it("logs nothing when the payment is refused", async () => {
    answers = {
      invoices: { data: { id: "inv-1", total: 110, amount_paid: 0, xero_invoice_id: null }, error: null },
      "invoice_payments:insert": { data: null, error: { code: "23514" } },
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await postPayment(req("POST", { amount: 50, paid_on: "2026-11-30" }), { params: Promise.resolve({ id: "inv-1" }) });
    expect(res.status).toBe(500);
    expect(inserts.some((i) => i.table === "invoice_events")).toBe(false);
  });

  it("logs a removed payment", async () => {
    answers = {
      "invoice_payments:select": { data: { amount: 50, paid_on: "2026-11-30", method: "cash" }, error: null },
      "invoice_payments:delete": { data: null, error: null, count: 1 },
    };
    const res = await deletePayment(req("DELETE"), { params: Promise.resolve({ id: "inv-1", paymentId: "p1" }) });
    expect(res.status).toBe(200);
    expect(inserts.find((i) => i.table === "invoice_events")?.payload).toMatchObject({
      kind: "payment_removed",
      detail: { amount: 50, payment_id: "p1" },
    });
  });

  it("refuses technicians before any write", async () => {
    const { NextResponse } = await import("next/server");
    requireOfficeOrAdmin.mockResolvedValue({ ok: false, response: NextResponse.json({ error: "Insufficient permissions" }, { status: 403 }) });
    const res = await deletePayment(req("DELETE"), { params: Promise.resolve({ id: "inv-1", paymentId: "p1" }) });
    expect(res.status).toBe(403);
    expect(inserts).toEqual([]);
  });
});

describe("the send, push and poll paths record their rows", () => {
  const src = (p: string) => readFileSync(p, "utf8");
  it("send logs emailed with addresses and file names after the email has gone", () => {
    const s = src("app/api/invoices/[id]/send/route.ts");
    expect(s.indexOf('"emailed"')).toBeGreaterThan(s.indexOf("if (sendError) throw"));
    expect(s).toContain("emailedDetail(");
  });
  it("Xero push logs pushed / updated; the poll logs paid", () => {
    expect(src("app/api/xero/push-invoice/route.ts")).toMatch(/isUpdate \? "xero_updated" : "xero_pushed"/);
    expect(src("lib/xero.ts")).toContain('"paid_in_xero"');
  });
});
