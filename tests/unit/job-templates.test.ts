import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  formToTemplateLines,
  linesFromJobPos,
  parseTemplateBody,
  renderTitle,
  siteLabel,
  templateFromRow,
  templateLinesToForm,
  templateWriteError,
  TEMPLATES_NOT_SWITCHED_ON,
} from "@/lib/job-templates";

// Job templates (0128, 1 Dec 2026). Office/admin only, every read and write as
// the CALLER (never the service role), fixed sentences out.

const guard = vi.fn();
vi.mock("@/lib/api/guards", () => ({ requireOfficeOrAdmin: (...a: unknown[]) => guard(...a) }));
vi.mock("@/lib/monitoring", () => ({ reportError: vi.fn() }));
const adminConstructed = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { adminConstructed(); return {}; } }));

interface Op { table: string; action: string; payload?: unknown; filters: unknown[][] }
let ops: Op[] = [];
let rpcs: { fn: string; args: unknown }[] = [];
let tables: Record<string, unknown[]> = {};
let failSelect: Record<string, { code?: string; message: string }> = {};
let rpcError: { code?: string; message: string } | null = null;

function client() {
  return {
    rpc: async (fn: string, args: unknown) => {
      rpcs.push({ fn, args });
      return rpcError ? { data: null, error: rpcError } : { data: (args as { p_template: { id?: string } }).p_template.id ?? "new-tpl", error: null };
    },
    from(table: string) {
      const op: Op = { table, action: "select", filters: [] };
      ops.push(op);
      const answer = () => {
        if (op.action === "select" && failSelect[table]) return { data: null, error: failSelect[table] };
        let rows = tables[table] ?? [];
        for (const [m, col, v] of op.filters) if (m === "eq") rows = rows.filter((r) => (r as Record<string, unknown>)[col as string] === v);
        if (op.action === "update") return { data: rows.map((r) => ({ id: (r as { id: string }).id })), error: null };
        if (op.action === "delete") return { data: null, error: null };
        return { data: rows, error: null };
      };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => (op.filters.push(["eq", c, v]), chain);
      chain.order = () => chain;
      chain.update = (p: unknown) => ((op.action = "update"), (op.payload = p), chain);
      chain.delete = () => ((op.action = "delete"), chain);
      chain.maybeSingle = async () => {
        const a = answer();
        return { ...a, data: Array.isArray(a.data) ? a.data[0] ?? null : a.data };
      };
      chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(answer()).then(res, rej);
      return chain;
    },
  };
}
vi.mock("@/lib/api/caller-client", () => ({ callerClient: async () => client() }));

import { GET, POST } from "@/app/api/job-templates/route";
import { PATCH, DELETE } from "@/app/api/job-templates/[id]/route";
import { POST as SAVE_AS } from "@/app/api/jobs/[id]/save-as-template/route";

const CC1 = "11111111-1111-4111-8111-111111111111";
const CC2 = "22222222-2222-4222-8222-222222222222";
const TPL = "33333333-3333-4333-8333-333333333333";
const JOB = "44444444-4444-4444-8444-444444444444";
const CUST = "55555555-5555-4555-8555-555555555555";

const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

beforeEach(() => {
  vi.clearAllMocks();
  guard.mockResolvedValue({ ok: true, userId: "office-1", role: "office" });
  ops = [];
  rpcs = [];
  failSelect = {};
  rpcError = null;
  tables = {
    job_templates: [
      {
        id: TPL,
        name: "Luxton — standard lot",
        customer_id: CUST,
        job_type: "project",
        priority: "normal",
        title_pattern: "{site} — Sewer & Stormwater",
        description: "Sewer and storm",
        is_active: true,
        customers: { name: "Kim", company: "Luxton Homes" },
        job_template_lines: [
          { cost_centre_id: CC2, stage: null, allocated_hours: "4", allocated_amount: null, sort_order: 1 },
          { cost_centre_id: CC1, stage: "Sewer", allocated_hours: 16, allocated_amount: "5000", sort_order: 0 },
          { cost_centre_id: null, stage: "Gone", allocated_hours: 1, allocated_amount: null, sort_order: 2 },
        ],
      },
    ],
    jobs: [{ id: JOB, customer_id: CUST, job_type: "project", priority: "high", description: "Lot 7" }],
    purchase_orders: [
      {
        id: "po1",
        job_id: JOB,
        po_cost_centers: [
          { name: "Transport", cost_centre_id: CC2, allocated_hours: 4, allocated_amount: 0, sort_order: 1 },
          { name: "Sewer", cost_centre_id: CC1, allocated_hours: "16", allocated_amount: "5000.004", sort_order: 0 },
          { name: "Simpro line", cost_centre_id: null, allocated_hours: 2, allocated_amount: 100, sort_order: 2 },
        ],
      },
    ],
    cost_centres: [
      { id: CC1, name: "Below Ground Drainage" },
      { id: CC2, name: "Transport" },
    ],
  };
});

describe("rules", () => {
  it("reads a template, lines in order, dropping a line whose cost centre is gone", () => {
    const t = templateFromRow(tables.job_templates[0] as never);
    expect(t.customerName).toBe("Luxton Homes");
    expect(t.lines).toEqual([
      { costCentreId: CC1, stage: "Sewer", hours: 16, amount: 5000 },
      { costCentreId: CC2, stage: null, hours: 4, amount: null },
    ]);
    expect(templateLinesToForm(t.lines)).toEqual([
      { costCentreId: CC1, stage: "Sewer", amount: "5000", hours: "16" },
      { costCentreId: CC2, stage: "", amount: "", hours: "4" },
    ]);
  });

  it("checks a body with fixed sentences", () => {
    expect(parseTemplateBody({ name: "  " })).toEqual({ ok: false, error: "Give the template a name (up to 100 characters)." });
    expect(parseTemplateBody({ name: "x", jobType: "party" })).toMatchObject({ ok: false });
    expect(parseTemplateBody({ name: "x", priority: "asap" })).toMatchObject({ ok: false });
    expect(parseTemplateBody({ name: "x", customerId: "nope" })).toMatchObject({ ok: false });
    expect(parseTemplateBody({ name: "x", lines: [{ costCentreId: "x" }] })).toEqual({ ok: false, error: "Pick a cost centre for every line." });
    expect(parseTemplateBody({ name: "x", lines: [{ costCentreId: CC1, hours: "-2" }] })).toEqual({ ok: false, error: "Check the hours on each line." });
    expect(parseTemplateBody({ name: "x", lines: [{ costCentreId: CC1, amount: "abc" }] })).toEqual({ ok: false, error: "Check the amount on each line." });
    expect(parseTemplateBody({ name: "x", lines: Array.from({ length: 31 }, () => ({ costCentreId: CC1 })) })).toMatchObject({ ok: false });
    expect(parseTemplateBody({ name: "x", titlePattern: "t".repeat(201) })).toMatchObject({ ok: false });
  });

  it("builds the function's arguments", () => {
    const r = parseTemplateBody({
      id: TPL,
      name: " Luxton ",
      customerId: CUST,
      jobType: "project",
      priority: "",
      titlePattern: "{site}",
      description: "  ",
      lines: [{ costCentreId: CC1, stage: " Sewer ", hours: "16", amount: "$5,000" }, { costCentreId: CC2 }],
    });
    expect(r).toEqual({
      ok: true,
      rpc: {
        p_template: { id: TPL, name: "Luxton", customer_id: CUST, job_type: "project", priority: null, title_pattern: "{site}", description: null, is_active: true },
        p_lines: [
          { cost_centre_id: CC1, stage: "Sewer", allocated_hours: 16, allocated_amount: 5000 },
          { cost_centre_id: CC2, stage: null, allocated_hours: 0, allocated_amount: null },
        ],
      },
    });
  });

  it("fills a title from its pattern", () => {
    expect(renderTitle("{site} — Sewer & Stormwater", { site: "Lot 827 Ribbonwood" })).toBe("Lot 827 Ribbonwood — Sewer & Stormwater");
    expect(renderTitle("{site} — Sewer", { site: "" })).toBe("Sewer");
    expect(renderTitle("{Customer}: {site}", { customer: "Luxton Homes", site: "Lot 9" })).toBe("Luxton Homes: Lot 9");
    expect(renderTitle(null, { site: "x" })).toBe("");
    expect(siteLabel({ name: " ", address_line1: "12 Smith St", suburb: "Epping" })).toBe("12 Smith St, Epping");
    expect(siteLabel({ name: "Lot 9" })).toBe("Lot 9");
  });

  it("drops blank form rows", () => {
    expect(formToTemplateLines([{ costCentreId: "", stage: "", amount: "", hours: "" }, { costCentreId: CC1, stage: "", amount: "", hours: "3" }])).toEqual([
      { costCentreId: CC1, stage: "", hours: "3", amount: "" },
    ]);
  });

  it("takes a job's tagged PO lines, stage only when it differs from the cost centre", () => {
    const r = linesFromJobPos(
      [
        { name: "Below Ground Drainage", cost_centre_id: CC1, allocated_hours: 10, allocated_amount: 0 },
        { name: "Sewer", cost_centre_id: CC1, allocated_hours: "16", allocated_amount: "5000" },
        { name: "Old", cost_centre_id: null, allocated_hours: 1, allocated_amount: 1 },
      ],
      new Map([[CC1, "Below Ground Drainage"]])
    );
    expect(r).toEqual({
      lines: [
        { costCentreId: CC1, stage: null, hours: 10, amount: null },
        { costCentreId: CC1, stage: "Sewer", hours: 16, amount: 5000 },
      ],
      skipped: 1,
    });
  });

  it("maps database errors to fixed sentences", () => {
    expect(templateWriteError({ code: "42883" })).toEqual({ status: 409, error: TEMPLATES_NOT_SWITCHED_ON });
    expect(templateWriteError({ code: "PGRST205" }).status).toBe(409);
    expect(templateWriteError({ code: "23505" }).error).toBe("There's already a template with that name.");
    expect(templateWriteError({ code: "42501" }).status).toBe(403);
    expect(templateWriteError({ code: "XX000" })).toEqual({ status: 500, error: "Couldn't save the template. Try again." });
  });
});

describe("routes", () => {
  it("refuse anyone the guard refuses, before any read", async () => {
    guard.mockResolvedValue({ ok: false, response: new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }) });
    expect((await GET(req("/api/job-templates", "GET"))).status).toBe(403);
    expect((await POST(req("/api/job-templates", "POST", { name: "x" }))).status).toBe(403);
    expect((await PATCH(req(`/api/job-templates/${TPL}`, "PATCH", { isActive: false }), { params: Promise.resolve({ id: TPL }) })).status).toBe(403);
    expect((await DELETE(req(`/api/job-templates/${TPL}`, "DELETE"), { params: Promise.resolve({ id: TPL }) })).status).toBe(403);
    expect((await SAVE_AS(req(`/api/jobs/${JOB}/save-as-template`, "POST", { name: "x" }), { params: Promise.resolve({ id: JOB }) })).status).toBe(403);
    expect(ops).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("GET lists templates; before 0128 says it isn't ready", async () => {
    const res = await GET(req("/api/job-templates?active=1", "GET"));
    const body = await res.json();
    expect(body.ready).toBe(true);
    expect(body.templates[0].name).toBe("Luxton — standard lot");
    expect(ops[0].filters).toContainEqual(["eq", "is_active", true]);

    failSelect.job_templates = { code: "PGRST205", message: "Could not find the table 'public.job_templates' in the schema cache" };
    const missing = await GET(req("/api/job-templates", "GET"));
    expect(await missing.json()).toEqual({ ready: false, templates: [] });
  });

  it("GET never answers raw database text", async () => {
    failSelect.job_templates = { code: "XX000", message: "secret internals" };
    const res = await GET(req("/api/job-templates", "GET"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("POST saves through save_job_template as the caller, never the service role", async () => {
    const res = await POST(req("/api/job-templates", "POST", { id: TPL, name: "Luxton", lines: [{ costCentreId: CC1, hours: 8 }] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: TPL });
    expect(rpcs[0].fn).toBe("save_job_template");
    expect(adminConstructed).not.toHaveBeenCalled();
  });

  it("POST: bad body 400, duplicate name 409, before 0128 409", async () => {
    expect((await POST(req("/api/job-templates", "POST", { name: "" }))).status).toBe(400);
    rpcError = { code: "23505", message: "duplicate key value violates unique constraint" };
    const dup = await POST(req("/api/job-templates", "POST", { name: "Luxton" }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error).toBe("There's already a template with that name.");
    rpcError = { code: "PGRST202", message: "Could not find the function" };
    const off = await POST(req("/api/job-templates", "POST", { name: "Luxton" }));
    expect((await off.json()).error).toBe(TEMPLATES_NOT_SWITCHED_ON);
  });

  it("PATCH { isActive } only flips the flag; a full save goes through the function with the URL's id", async () => {
    const res = await PATCH(req(`/api/job-templates/${TPL}`, "PATCH", { isActive: false }), { params: Promise.resolve({ id: TPL }) });
    expect(res.status).toBe(200);
    expect(ops.find((o) => o.action === "update")?.payload).toEqual({ is_active: false });
    expect(rpcs).toHaveLength(0);

    const other = "66666666-6666-4666-8666-666666666666";
    const full = await PATCH(req(`/api/job-templates/${TPL}`, "PATCH", { id: other, name: "Renamed" }), { params: Promise.resolve({ id: TPL }) });
    expect(full.status).toBe(200);
    expect((rpcs[0].args as { p_template: { id: string } }).p_template.id).toBe(TPL);

    const gone = "77777777-7777-4777-8777-777777777777";
    expect((await PATCH(req(`/api/job-templates/${gone}`, "PATCH", { name: "x" }), { params: Promise.resolve({ id: gone }) })).status).toBe(404);
    expect((await PATCH(req(`/api/job-templates/nope`, "PATCH", { name: "x" }), { params: Promise.resolve({ id: "nope" }) })).status).toBe(404);
  });

  it("DELETE removes the template", async () => {
    const res = await DELETE(req(`/api/job-templates/${TPL}`, "DELETE"), { params: Promise.resolve({ id: TPL }) });
    expect(res.status).toBe(200);
    expect(ops.find((o) => o.action === "delete")?.filters).toContainEqual(["eq", "id", TPL]);
  });

  it("Save as template copies the job's shape and its tagged PO lines", async () => {
    const res = await SAVE_AS(req(`/api/jobs/${JOB}/save-as-template`, "POST", { name: "Luxton lot", titlePattern: "{site} — Drainage" }), {
      params: Promise.resolve({ id: JOB }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ lines: 2, skipped: 1 });
    const args = rpcs[0].args as { p_template: Record<string, unknown>; p_lines: unknown[] };
    expect(args.p_template).toMatchObject({ name: "Luxton lot", customer_id: CUST, job_type: "project", priority: "high", description: "Lot 7", title_pattern: "{site} — Drainage" });
    expect(args.p_lines).toEqual([
      { cost_centre_id: CC1, stage: "Sewer", allocated_hours: 16, allocated_amount: 5000 },
      { cost_centre_id: CC2, stage: null, allocated_hours: 4, allocated_amount: null },
    ]);
    expect(adminConstructed).not.toHaveBeenCalled();
  });

  it("Save as template can leave the customer off, and 404s an unknown job", async () => {
    await SAVE_AS(req(`/api/jobs/${JOB}/save-as-template`, "POST", { name: "Any builder", includeCustomer: false }), { params: Promise.resolve({ id: JOB }) });
    expect((rpcs[0].args as { p_template: { customer_id: unknown } }).p_template.customer_id).toBeNull();
    const other = "88888888-8888-4888-8888-888888888888";
    expect((await SAVE_AS(req(`/api/jobs/${other}/save-as-template`, "POST", { name: "x" }), { params: Promise.resolve({ id: other }) })).status).toBe(404);
  });
});
