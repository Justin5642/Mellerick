import type { Outbox } from "../outbox/outbox";
import type { IdGen } from "../ids";
import type { WriteOperation, WriteOp } from "../outbox/types";
import { systemTime, type TimeSource } from "../time";
import { closeProblem, TimeEntryRefused } from "./timeEntries";
import type { NonJobCode, OpenNonJob } from "../../nonJobTime";

// Non-job time writes (0145 — a draft, not applied yet), through the outbox so
// they work offline. Client UUID primary keys make a replay idempotent;
// staff_id is forced to the caller by the database anyway. One open entry per
// person (non_job_time_one_open) — clock off before clocking on again.

export class NonJobTimeRepository {
  constructor(
    private outbox: Outbox,
    private ids: IdGen,
    private time: TimeSource = systemTime
  ) {}

  /** Clock on to non-job time now (or at `atIso`, never in the future). */
  async clockOn(input: { staffId: string; code: NonJobCode; atIso?: string; notes?: string | null }): Promise<OpenNonJob> {
    const rowId = this.ids.newId();
    const now = this.time.nowIso();
    const at = input.atIso && Date.parse(input.atIso) <= Date.parse(now) ? new Date(input.atIso).toISOString() : now;
    await this.enqueue(rowId, "insert", {
      staff_id: input.staffId,
      code: input.code,
      clock_in: at,
      ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 500) } : {}),
    });
    return { id: rowId, code: input.code, clockInIso: at };
  }

  /** Clock off an open non-job entry now (or at `atIso`). */
  async clockOff(input: { entryId: string; clockInIso: string; atIso?: string }): Promise<string> {
    const now = this.time.nowIso();
    const at = input.atIso && Date.parse(input.atIso) <= Date.parse(now) ? new Date(input.atIso).toISOString() : now;
    const problem = closeProblem(input.clockInIso, at);
    if (problem) throw new TimeEntryRefused(problem, input.clockInIso);
    return this.enqueue(input.entryId, "update", { clock_out: at });
  }

  private async enqueue(rowId: string, op: WriteOp, payload: Record<string, unknown>): Promise<string> {
    const id = this.ids.newId();
    const write: WriteOperation = {
      kind: "write",
      id,
      rowId,
      aggregate: "non_job_time",
      op,
      table: "non_job_time",
      payload,
      status: "pending",
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: this.time.nowMs(),
    };
    await this.outbox.enqueue(write);
    return id;
  }
}
