import type { BuilderPoLineInput } from "@/lib/builder-po";

// Job templates (Justin, 1 Dec 2026: "Job template for Luxton jobs"). A
// builder's lots repeat one shape; a template holds it — name, optional
// customer, job type, priority, title pattern, description and cost-centre
// lines (company cost centre, optional stage name, allowed hours, optional
// amount). Settings → Job templates edits them; New Job fills its form from
// one; a job page can be saved as one. Office/admin only (RLS in migration 0128, drafted).
// Pure rules here; the routes are /api/job-templates and
// /api/jobs/[id]/save-as-template.

export const TEMPLATE_NAME_MAX = 100;
export const TITLE_PATTERN_MAX = 200;
export const DESCRIPTION_MAX = 5000;
export const STAGE_MAX = 100;
export const MAX_LINES = 30;

export const JOB_TYPES = ["service", "installation", "maintenance", "emergency", "quote", "project"] as const;
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

/** The columns a template is read with (named — never "*"). */
export const TEMPLATE_SELECT =
  "id, name, customer_id, job_type, priority, title_pattern, description, is_active, customers(name, company), " +
  "job_template_lines(cost_centre_id, stage, allocated_hours, allocated_amount, sort_order)";

export const TEMPLATES_NOT_SWITCHED_ON = "Job templates aren't switched on yet.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export interface TemplateLine {
  costCentreId: string;
  stage: string | null;
  hours: number;
  /** Ex GST; null = none set. */
  amount: number | null;
}

export interface JobTemplate {
  id: string;
  name: string;
  customerId: string | null;
  customerName: string | null;
  jobType: string | null;
  priority: string | null;
  titlePattern: string | null;
  description: string | null;
  isActive: boolean;
  lines: TemplateLine[];
}

/** The database's rows → a template. Lines with no cost centre (it was deleted) are dropped. */
export function templateFromRow(row: {
  id: string;
  name: string;
  customer_id: string | null;
  job_type: string | null;
  priority: string | null;
  title_pattern: string | null;
  description: string | null;
  is_active: boolean | null;
  customers?: { name: string | null; company: string | null } | { name: string | null; company: string | null }[] | null;
  job_template_lines?: { cost_centre_id: string | null; stage: string | null; allocated_hours: number | string | null; allocated_amount: number | string | null; sort_order: number | null }[] | null;
}): JobTemplate {
  const cust = Array.isArray(row.customers) ? row.customers[0] : row.customers;
  return {
    id: row.id,
    name: row.name,
    customerId: row.customer_id,
    customerName: cust ? (cust.company?.trim() || cust.name || null) : null,
    jobType: row.job_type,
    priority: row.priority,
    titlePattern: row.title_pattern,
    description: row.description,
    isActive: row.is_active !== false,
    lines: [...(row.job_template_lines ?? [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .filter((l) => !!l.cost_centre_id)
      .map((l) => ({
        costCentreId: l.cost_centre_id as string,
        stage: l.stage,
        hours: Number(l.allocated_hours) || 0,
        amount: l.allocated_amount === null || l.allocated_amount === undefined ? null : Number(l.allocated_amount),
      })),
  };
}

function money(v: unknown): number | null | "bad" {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return "bad";
  return Math.round(n * 100) / 100;
}

function text(v: unknown, max: number): string | null | "bad" {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return "bad";
  const t = v.trim();
  if (!t) return null;
  return t.length > max ? "bad" : t;
}

export interface SaveTemplateRpc {
  p_template: {
    id?: string;
    name: string;
    customer_id: string | null;
    job_type: string | null;
    priority: string | null;
    title_pattern: string | null;
    description: string | null;
    is_active: boolean;
  };
  p_lines: { cost_centre_id: string; stage: string | null; allocated_hours: number; allocated_amount: number | null }[];
}

/**
 * Checks a request body and turns it into save_job_template()'s arguments.
 * Body: { id?, name, customerId?, jobType?, priority?, titlePattern?,
 * description?, isActive?, lines: [{ costCentreId, stage?, hours?, amount? }] }.
 * Fixed sentences only.
 */
export function parseTemplateBody(body: unknown, id?: string): { ok: true; rpc: SaveTemplateRpc } | { ok: false; error: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const name = text(b.name, TEMPLATE_NAME_MAX);
  if (!name || name === "bad") return { ok: false, error: `Give the template a name (up to ${TEMPLATE_NAME_MAX} characters).` };
  if (b.customerId != null && b.customerId !== "" && !isUuid(b.customerId)) return { ok: false, error: "That customer isn't right." };
  const jobType = b.jobType == null || b.jobType === "" ? null : String(b.jobType);
  if (jobType && !(JOB_TYPES as readonly string[]).includes(jobType)) return { ok: false, error: "Pick a job type from the list." };
  const priority = b.priority == null || b.priority === "" ? null : String(b.priority);
  if (priority && !(PRIORITIES as readonly string[]).includes(priority)) return { ok: false, error: "Pick a priority from the list." };
  const titlePattern = text(b.titlePattern, TITLE_PATTERN_MAX);
  if (titlePattern === "bad") return { ok: false, error: `The title pattern is too long (at most ${TITLE_PATTERN_MAX} characters).` };
  const description = text(b.description, DESCRIPTION_MAX);
  if (description === "bad") return { ok: false, error: `The description is too long (at most ${DESCRIPTION_MAX} characters).` };
  if (b.isActive !== undefined && typeof b.isActive !== "boolean") return { ok: false, error: "That isn't a valid template." };

  const rawLines = b.lines ?? [];
  if (!Array.isArray(rawLines)) return { ok: false, error: "That isn't a valid template." };
  if (rawLines.length > MAX_LINES) return { ok: false, error: `A template can have at most ${MAX_LINES} cost-centre lines.` };
  const lines: SaveTemplateRpc["p_lines"] = [];
  for (const raw of rawLines) {
    const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (!isUuid(l.costCentreId)) return { ok: false, error: "Pick a cost centre for every line." };
    const stage = text(l.stage, STAGE_MAX);
    if (stage === "bad") return { ok: false, error: `A stage name is too long (at most ${STAGE_MAX} characters).` };
    const hours = money(l.hours);
    if (hours === "bad") return { ok: false, error: "Check the hours on each line." };
    const amount = money(l.amount);
    if (amount === "bad") return { ok: false, error: "Check the amount on each line." };
    lines.push({ cost_centre_id: l.costCentreId, stage, allocated_hours: hours ?? 0, allocated_amount: amount });
  }

  const tplId = id ?? (isUuid(b.id) ? b.id : undefined);
  return {
    ok: true,
    rpc: {
      p_template: {
        ...(tplId ? { id: tplId } : {}),
        name,
        customer_id: isUuid(b.customerId) ? b.customerId : null,
        job_type: jobType,
        priority,
        title_pattern: titlePattern,
        description,
        is_active: b.isActive === undefined ? true : (b.isActive as boolean),
      },
      p_lines: lines,
    },
  };
}

/** A database error from a template write → a fixed sentence and status. */
export function templateWriteError(err: { code?: string } | null | undefined): { status: number; error: string } {
  const code = err?.code ?? "";
  if (["42P01", "PGRST205", "42883", "PGRST202"].includes(code)) return { status: 409, error: TEMPLATES_NOT_SWITCHED_ON };
  if (code === "23505") return { status: 409, error: "There's already a template with that name." };
  if (code === "42501") return { status: 403, error: "Only the office can change job templates." };
  if (code === "23503") return { status: 400, error: "That customer or cost centre isn't there any more." };
  if (code === "23514" || code === "22023" || code === "22P02") return { status: 400, error: "That isn't a valid template." };
  return { status: 500, error: "Couldn't save the template. Try again." };
}

export const isTemplatesMissing = (code?: string) => ["42P01", "PGRST205"].includes(code ?? "");

/**
 * The job title from a pattern: {site} → the site (name, else street,
 * suburb), {customer} → the customer. A placeholder with nothing to fill is
 * removed along with a dash or comma left dangling. No pattern → "".
 */
export function renderTitle(pattern: string | null | undefined, values: { site?: string | null; customer?: string | null }): string {
  if (!pattern) return "";
  const filled = pattern.replace(/\{(site|customer)\}/gi, (_, k: string) => (values[k.toLowerCase() as "site" | "customer"] ?? "").trim());
  return filled
    .replace(/\s+/g, " ")
    .replace(/^\s*[—–\-,:|]\s*/, "")
    .replace(/\s*[—–\-,:|]\s*$/, "")
    .trim()
    .slice(0, TITLE_PATTERN_MAX);
}

/** How a site reads in a title: its name, else "street, suburb". */
export function siteLabel(site: { name?: string | null; address_line1?: string | null; suburb?: string | null } | null | undefined): string {
  if (!site) return "";
  if (site.name?.trim()) return site.name.trim();
  return [site.address_line1, site.suburb].map((s) => s?.trim()).filter(Boolean).join(", ");
}

/** A template's lines as New Job's PO split rows. */
export function templateLinesToForm(lines: readonly TemplateLine[]): BuilderPoLineInput[] {
  return lines.map((l) => ({
    costCentreId: l.costCentreId,
    stage: l.stage ?? "",
    amount: l.amount === null ? "" : String(l.amount),
    hours: l.hours ? String(l.hours) : "",
  }));
}

/** New Job's form → the fields a template is filled from. */
export function formToTemplateLines(rows: readonly BuilderPoLineInput[]): { costCentreId: string; stage: string; hours: string; amount: string }[] {
  return rows
    .filter((r) => r.costCentreId || r.stage.trim() || r.amount.trim() || r.hours.trim())
    .map((r) => ({ costCentreId: r.costCentreId, stage: r.stage, hours: r.hours, amount: r.amount }));
}

/**
 * A job's PO lines → template lines (Save as template). Lines with no company
 * cost centre are left out (a template line needs one); a line named after
 * its cost centre has no stage. Hours and amounts come across as they are.
 */
export function linesFromJobPos(
  lines: readonly { name: string | null; cost_centre_id: string | null; allocated_hours: number | string | null; allocated_amount: number | string | null }[],
  centreNames: Map<string, string>
): { lines: { costCentreId: string; stage: string | null; hours: number; amount: number | null }[]; skipped: number } {
  const out: { costCentreId: string; stage: string | null; hours: number; amount: number | null }[] = [];
  let skipped = 0;
  for (const l of lines) {
    if (!l.cost_centre_id) {
      skipped++;
      continue;
    }
    const name = (l.name ?? "").trim();
    const centre = centreNames.get(l.cost_centre_id) ?? "";
    const hours = Number(l.allocated_hours);
    const amount = l.allocated_amount === null || l.allocated_amount === undefined ? null : Number(l.allocated_amount);
    out.push({
      costCentreId: l.cost_centre_id,
      stage: name && name.toLowerCase() !== centre.toLowerCase() ? name.slice(0, STAGE_MAX) : null,
      hours: Number.isFinite(hours) && hours > 0 ? Math.round(hours * 100) / 100 : 0,
      amount: amount !== null && Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null,
    });
  }
  return { lines: out.slice(0, MAX_LINES), skipped };
}
