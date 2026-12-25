// Hours per stage and per company cost centre (Justin, 2 Dec 2026).
//
// A stage is one of the job's builder PO lines (po_cost_centers) with its own
// allocated hours; a company cost centre (cost_centres, 0087 — e.g. Below
// Ground Drainage) groups the stages tagged with it. Each stage is measured
// against its own hours. Time clocked on to a stage AFTER it was marked
// complete is a return visit for repairs: it never eats into that stage's
// hours, but it still counts for the cost centre as a whole.
//
// HOURS ONLY — no amount, rate or value goes in or out.

import { isRepairEntry } from "@/lib/over-hours";

export interface StageLine {
  id: string;
  name: string | null;
  cost_centre_id?: string | null;
  allocated_hours: number | string | null;
  completed_at?: string | null;
}

export interface StageEntry {
  cost_center_id: string | null;
  hours: number | string | null;
  clock_in: string | null;
  entry_type?: string | null;
  variation_id?: string | null;
  /** Extra work time (0144 (draft)): never counts toward a stage either. */
  extra_work_id?: string | null;
}

export interface StageHours {
  /** Hours on the stage before it was finished — measured against its allocation. */
  stageHours: number;
  /** Hours clocked on after it was finished (repairs). */
  repairHours: number;
}

export interface CentreHours {
  /** The company cost centre, or null for stages not tagged with one. */
  centreId: string | null;
  stageCount: number;
  allocatedHours: number;
  stageHours: number;
  repairHours: number;
  /** stageHours + repairHours — everything the cost centre has used. */
  totalHours: number;
}

const num = (v: number | string | null | undefined) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Hours per stage (stage vs repairs) and rolled up per company cost centre. */
export function summariseStageHours(
  lines: readonly StageLine[],
  entries: readonly StageEntry[],
): { byLine: Record<string, StageHours>; byCentre: CentreHours[] } {
  const byLine: Record<string, StageHours> = {};
  const lineById = new Map(lines.map((l) => [l.id, l]));
  for (const l of lines) byLine[l.id] = { stageHours: 0, repairHours: 0 };

  for (const e of entries) {
    // Travel is tracked on its own; variation time is costed on its variation (0120).
    if (!e.cost_center_id || e.entry_type === "travel" || e.variation_id || e.extra_work_id) continue;
    const line = lineById.get(e.cost_center_id);
    if (!line) continue;
    const h = Math.max(0, num(e.hours));
    if (h <= 0) continue;
    if (isRepairEntry(e, line.completed_at)) byLine[line.id].repairHours += h;
    else byLine[line.id].stageHours += h;
  }
  for (const id of Object.keys(byLine)) {
    byLine[id] = { stageHours: round1(byLine[id].stageHours), repairHours: round1(byLine[id].repairHours) };
  }

  const centres = new Map<string | null, CentreHours>();
  for (const l of lines) {
    const key = l.cost_centre_id ?? null;
    let c = centres.get(key);
    if (!c) {
      c = { centreId: key, stageCount: 0, allocatedHours: 0, stageHours: 0, repairHours: 0, totalHours: 0 };
      centres.set(key, c);
    }
    c.stageCount++;
    c.allocatedHours += Math.max(0, num(l.allocated_hours));
    c.stageHours += byLine[l.id].stageHours;
    c.repairHours += byLine[l.id].repairHours;
  }
  const byCentre = [...centres.values()].map((c) => ({
    ...c,
    allocatedHours: round1(c.allocatedHours),
    stageHours: round1(c.stageHours),
    repairHours: round1(c.repairHours),
    totalHours: round1(c.stageHours + c.repairHours),
  }));
  // Tagged centres first (in the order their first stage appears), untagged last.
  byCentre.sort((a, b) => (a.centreId === null ? 1 : 0) - (b.centreId === null ? 1 : 0));
  return { byLine, byCentre };
}
