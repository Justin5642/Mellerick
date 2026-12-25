import { Outbox, systemClock, type Clock } from "./outbox/outbox";
import { attachmentKey } from "./outbox/orphanAttachments";
import { Processor } from "./outbox/processor";
import type { OutboxStore } from "./outbox/store";
import type { Operation } from "./outbox/types";
import type { SupabaseGateway, ApiBridge } from "./gateway";
import type { Connectivity } from "./net/connectivity";
import { SyncEngine } from "./syncEngine";
import { cryptoIdGen, type IdGen } from "./ids";
import { TimeEntriesRepository } from "./repositories/timeEntries";
import { NonJobTimeRepository } from "./repositories/nonJobTime";
import type { OpenNonJob } from "../nonJobTime";
import { JobPhotosRepository } from "./repositories/jobPhotos";
import { JobNotesRepository } from "./repositories/jobNotes";
import { JobStageNotesRepository } from "./repositories/jobStageNotes";
import { SignatureRepository } from "./repositories/signature";
import { VoiceReportRepository } from "./repositories/voiceReport";
import { FinanceRepository } from "./repositories/finance";
import { CustomersRepository } from "./repositories/customers";
import { InventoryRepository } from "./repositories/inventory";
import { EquipmentRepository } from "./repositories/fleet";
import { JobBillingRepository } from "./repositories/jobBilling";
import { ApprovalsRepository } from "./repositories/approvals";
import { ScheduleRepository } from "./repositories/schedule";
import { JobsRepository } from "./repositories/jobs";
import { BackflowRepository } from "./repositories/backflow";
import { SettingsRepository } from "./repositories/settings";
import { VariationsRepository } from "./repositories/variations";
import { TruckLoadsRepository } from "./repositories/truckLoads";
import { BackflowReportsRepository } from "./repositories/backflowReports";

// The wired offline stack a screen consumes: repositories for writes, the sync
// engine to drive them out, and the outbox for the pending/failed badge.
export interface DataLayer {
  outbox: Outbox;
  engine: SyncEngine;
  timeEntries: TimeEntriesRepository;
  nonJobTime: NonJobTimeRepository;
  photos: JobPhotosRepository;
  notes: JobNotesRepository;
  stageNotes: JobStageNotesRepository;
  signature: SignatureRepository;
  voiceReport: VoiceReportRepository;
  finance: FinanceRepository;
  customers: CustomersRepository;
  inventory: InventoryRepository;
  equipment: EquipmentRepository;
  jobBilling: JobBillingRepository;
  approvals: ApprovalsRepository;
  schedule: ScheduleRepository;
  jobs: JobsRepository;
  backflow: BackflowRepository;
  settings: SettingsRepository;
  variations: VariationsRepository;
  truckLoads: TruckLoadsRepository;
  backflowReports: BackflowReportsRepository;
  /**
   * Discard `userId`'s queued work and every staged attachment no remaining
   * operation needs. For a sign-out the user has CONFIRMED (lib/signOutFlow.ts)
   * — stop the engine first.
   */
  clearLocalWorkFor(userId: string): Promise<void>;
}

export interface DataLayerDeps {
  store: OutboxStore;
  gateway: SupabaseGateway;
  api: ApiBridge;
  connectivity: Connectivity;
  ids?: IdGen;
  clock?: Clock;
  /** Refresh the auth session before a drain (Q4) — see SyncEngine. */
  ensureSession?: () => Promise<unknown>;
  /** Where a background drain's failure goes instead of an unhandled rejection. */
  onSyncError?: (error: unknown) => void;
  /** Told when an outbox operation dead-letters — see Outbox. */
  onDeadLetter?: (op: Operation, reason: string) => void;
  /** Who is signed in — stamps and filters queued work. See Outbox. */
  owner?: () => string | null;
  /** AppState 'active' subscription, so returning to the app drains. See SyncEngine. */
  onForeground?: (cb: () => void) => () => void;
  /**
   * The person's open non-job entry (0145, a draft), so a job clock-on can
   * close it at the same instant. Omitted = no interlock (tests, background drain).
   */
  findOpenNonJob?: (staffId: string) => Promise<OpenNonJob | null>;
  /** Told when a job clock-on closed non-job time (the banner hides it at once). */
  onNonJobClosed?: (staffId: string, entryId: string) => void;
}

// Composition root, injectable end-to-end so the whole stack can be integration-
// tested with fakes (no native SQLite/netinfo). DataProvider calls this with the
// real adapters.
export function createDataLayer(deps: DataLayerDeps): DataLayer {
  const outbox = new Outbox(deps.store, deps.clock ?? systemClock, deps.onDeadLetter, deps.owner);
  const processor = new Processor(outbox, deps.gateway, deps.api, deps.connectivity);
  const engine = new SyncEngine(processor, deps.connectivity, deps.ensureSession, deps.onSyncError, deps.onForeground);
  const ids = deps.ids ?? cryptoIdGen;
  const timeEntries = new TimeEntriesRepository(outbox, ids);
  const nonJobTime = new NonJobTimeRepository(outbox, ids);
  const findOpenNonJob = deps.findOpenNonJob;
  if (findOpenNonJob) {
    timeEntries.beforeClockIn = async (staffId, atIso) => {
      const open = await findOpenNonJob(staffId);
      if (!open || !(Date.parse(open.clockInIso) < Date.parse(atIso))) return;
      await nonJobTime.clockOff({ entryId: open.id, clockInIso: open.clockInIso, atIso });
      deps.onNonJobClosed?.(staffId, open.id);
    };
  }
  const photos = new JobPhotosRepository(outbox, ids);
  const notes = new JobNotesRepository(outbox, ids);
  const stageNotes = new JobStageNotesRepository(outbox, ids);
  const signature = new SignatureRepository(outbox, ids);
  const voiceReport = new VoiceReportRepository(outbox, ids);
  const finance = new FinanceRepository(outbox, ids);
  const customers = new CustomersRepository(outbox, ids);
  const inventory = new InventoryRepository(outbox, ids);
  const equipment = new EquipmentRepository(outbox, ids);
  const jobBilling = new JobBillingRepository(outbox, ids);
  const approvals = new ApprovalsRepository(outbox, ids, finance);
  const schedule = new ScheduleRepository(outbox, ids);
  const jobs = new JobsRepository(outbox, ids);
  const backflow = new BackflowRepository(outbox, ids);
  const settings = new SettingsRepository(outbox, ids);
  const variations = new VariationsRepository(outbox, ids);
  const truckLoads = new TruckLoadsRepository(outbox, ids);
  const backflowReports = new BackflowReportsRepository(outbox, ids);
  async function clearLocalWorkFor(userId: string): Promise<void> {
    await outbox.clearForOwner(userId);
    // No grace period, unlike the drain's orphan sweep: nothing is being
    // enqueued during a sign-out, so every unreferenced file is garbage — and
    // these are job photos, receipts and signatures that must not outlive the
    // session. Another user's queued attachments are still referenced and kept.
    const [staged, referenced] = await Promise.all([deps.gateway.listStagedAttachments(), outbox.referencedAttachmentUris()]);
    // By key, not full path: the app's folder can move on an update.
    const referencedKeys = new Set([...referenced].map(attachmentKey));
    for (const file of staged) {
      if (!referencedKeys.has(attachmentKey(file.uri))) await deps.gateway.cleanupAttachment(file.uri); // never throws
    }
  }
  return { clearLocalWorkFor, outbox, engine, timeEntries, nonJobTime, photos, notes, stageNotes, signature, voiceReport, finance, customers, inventory, equipment, jobBilling, approvals, schedule, jobs, backflow, settings, variations, truckLoads, backflowReports };
}
