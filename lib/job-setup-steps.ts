// "Next steps" after New Job (UX audit, Dec 2026).
//
// Creating a job is several writes — the job, its extra crew, its builder PO,
// its bookings' cost centre — and PostgREST has no transaction across them
// (an RPC would need a migration). Instead of a toast like "Job created, but
// its PO didn't save", New Job now lands on the job with what didn't happen in
// the query string (`?setup=po,crew,cost_centre&crew=…&cc=…`), and the job
// page shows a "Next steps" card with a way to finish each one: Retry re-runs
// the same call New Job made (crew, cost centre); the PO, whose split isn't
// kept, links to the PO tab.
//
// Ids only — no amounts travel in the URL.

export type SetupStep = "po" | "crew" | "cost_centre";

export const SETUP_STEPS: readonly SetupStep[] = ["po", "crew", "cost_centre"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SetupFailures {
  po: boolean;
  /** The full crew New Job asked for (first = lead), when adding the rest failed. */
  crewIds: string[] | null;
  /** The company cost centre picked for the bookings, when applying it failed. */
  costCentreId: string | null;
}

export interface SetupPlan {
  steps: SetupStep[];
  crewIds: string[];
  costCentreId: string | null;
}

/** The query string to land on the job with; "" when nothing is left to do. */
export function setupQuery(f: SetupFailures): string {
  const steps: SetupStep[] = [];
  if (f.po) steps.push("po");
  const crew = (f.crewIds ?? []).filter((id) => UUID.test(id));
  if (crew.length > 1) steps.push("crew");
  const cc = f.costCentreId && UUID.test(f.costCentreId) ? f.costCentreId : null;
  if (cc) steps.push("cost_centre");
  if (steps.length === 0) return "";
  const q = new URLSearchParams();
  q.set("setup", steps.join(","));
  if (steps.includes("crew")) q.set("crew", crew.join(","));
  if (cc) q.set("cc", cc);
  return q.toString();
}

/** What the job page reads back. Unknown steps and malformed ids are dropped. */
export function parseSetup(get: (key: string) => string | null): SetupPlan {
  const raw = (get("setup") ?? "").split(",").map((s) => s.trim());
  const crewIds = (get("crew") ?? "").split(",").map((s) => s.trim()).filter((id) => UUID.test(id));
  const cc = (get("cc") ?? "").trim();
  const costCentreId = UUID.test(cc) ? cc : null;
  const steps = SETUP_STEPS.filter((s) => raw.includes(s)).filter(
    (s) => (s !== "crew" || crewIds.length > 1) && (s !== "cost_centre" || !!costCentreId)
  );
  return { steps, crewIds: steps.includes("crew") ? crewIds : [], costCentreId: steps.includes("cost_centre") ? costCentreId : null };
}

export const SETUP_STEP_TEXT: Record<SetupStep, { title: string; detail: string }> = {
  po: {
    title: "Add the builder's PO",
    detail: "The job was saved but its PO wasn't. Add it on the Purchase Orders tab.",
  },
  crew: {
    title: "Add the rest of the crew",
    detail: "The job has its first technician. The others weren't added yet.",
  },
  cost_centre: {
    title: "Give the bookings a cost centre",
    detail: "The bookings were made without a cost centre.",
  },
};
