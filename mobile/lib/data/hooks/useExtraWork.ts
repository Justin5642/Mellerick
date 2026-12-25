import { useCallback, useEffect, useState } from "react";
import { useDataLayer } from "../DataProvider";
import { useFlush } from "./useFlush";
import { persistOutboxAttachment } from "../attachments";
import { extraWorkSwitchedOn } from "../../extraWorkSwitch";
import {
  getMyOpenClockOnJob,
  listJobExtraWork,
  listJobExtraWorkMaterials,
  listJobExtraWorkPhotos,
} from "../reads/extraWork";
import {
  mergeExtraWork,
  mergeMaterials,
  mergePhotos,
  openClockWithQueue,
  type ExtraWorkMaterialRow,
  type ExtraWorkPhotoRow,
  type ExtraWorkRow,
  type ShownEntry,
  type ShownMaterial,
  type ShownPhoto,
} from "../../extraWorkQueue";
import { extraWorkFinishProblem } from "../../extraWork";
import type { EntryPatch } from "../repositories/extraWork";
import { forgetStart, loadStart, rememberStart } from "../../extraWorkMemory";
import type { Operation } from "../outbox/types";

// Extra work on one job (0144, draft): what the server (or the mirror) has,
// with this phone's queued steps laid over it, and the steps themselves —
// every one through the outbox. No money.

/** Is extra work switched on (0144 applied)? null while finding out. */
export function useExtraWorkEnabled(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void extraWorkSwitchedOn().then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** The outbox, re-read whenever it changes. */
function useOutboxOps(): Operation[] {
  const layer = useDataLayer();
  const [ops, setOps] = useState<Operation[]>([]);
  useEffect(() => {
    if (!layer) return;
    let live = true;
    const read = () => {
      layer.outbox
        .snapshot()
        .then((o) => live && setOps(o))
        .catch(() => {});
    };
    read();
    const off = layer.outbox.onChange(read);
    return () => {
      live = false;
      off();
    };
  }, [layer]);
  return ops;
}

/**
 * The finish check (Finish for today, Stage / job complete): the sentence that
 * refuses it while this person has extra work on the job not yet sent, or null.
 * Clock-off is never blocked. A failed read never blocks.
 */
export function useExtraWorkFinishProblem(jobId: string, userId: string): string | null {
  const ops = useOutboxOps();
  const [server, setServer] = useState<ExtraWorkRow[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      extraWorkSwitchedOn()
        .then((on) => (on ? listJobExtraWork(jobId) : []))
        .then((rows) => live && setServer(rows))
        .catch(() => live && setServer([]));
    void load();
    return () => {
      live = false;
    };
  }, [jobId, ops.length]);
  return extraWorkFinishProblem(mergeExtraWork(server ?? [], ops, jobId), jobId, userId);
}

export interface ExtraWorkState {
  ready: boolean;
  loading: boolean;
  error: unknown;
  entries: ShownEntry[];
  materials: ShownMaterial[];
  photos: ShownPhoto[];
  reload(): Promise<void>;
  newEntryId(): string;
  create(input: { id: string; raisedBy: string; status?: "draft" | "waiting_ok"; note?: string | null }): Promise<{ synced: boolean }>;
  update(id: string, patch: EntryPatch): Promise<{ synced: boolean }>;
  remove(id: string): Promise<{ synced: boolean }>;
  addPhoto(input: { entryId: string; uploadedBy: string; photoType: "before" | "after"; sourceUri: string }): Promise<{ synced: boolean }>;
  addMaterial(input: { entryId: string; optionId: string | null; name: string; quantity: number; unit: string | null }): Promise<{ synced: boolean }>;
  removeMaterial(id: string): Promise<{ synced: boolean }>;
  addDocket(input: { entryId: string; sourceUri: string }): Promise<{ synced: boolean }>;
  start(input: { entryId: string; staffId: string }): Promise<{ synced: boolean }>;
  finish(input: { entryId: string; staffId: string }): Promise<{ synced: boolean }>;
}

export function useExtraWork(jobId: string): ExtraWorkState {
  const layer = useDataLayer();
  const flush = useFlush();
  const ops = useOutboxOps();
  const [server, setServer] = useState<{ entries: ExtraWorkRow[]; materials: ExtraWorkMaterialRow[]; photos: ExtraWorkPhotoRow[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const reload = useCallback(async () => {
    try {
      const [entries, materials, photos] = await Promise.all([
        listJobExtraWork(jobId),
        listJobExtraWorkMaterials(jobId),
        listJobExtraWorkPhotos(jobId).catch(() => [] as ExtraWorkPhotoRow[]),
      ]);
      setServer({ entries, materials, photos });
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const need = useCallback(() => {
    if (!layer) throw new Error("The app is still starting — try again in a moment.");
    return layer;
  }, [layer]);

  const done = useCallback(async () => {
    const synced = await flush();
    if (synced) void reload();
    return { synced };
  }, [flush, reload]);

  const openClock = useCallback(
    async (staffId: string) => {
      const l = need();
      const server = await getMyOpenClockOnJob(staffId, jobId).catch(() => null);
      return openClockWithQueue(server, await l.outbox.snapshot(), jobId, staffId);
    },
    [need, jobId]
  );

  return {
    ready: !!layer,
    loading,
    error,
    entries: mergeExtraWork(server?.entries ?? [], ops, jobId),
    materials: mergeMaterials(server?.materials ?? [], ops, jobId),
    photos: mergePhotos(server?.photos ?? [], ops, jobId),
    reload,
    newEntryId: () => need().extraWork.newEntryId(),
    create: async (input) => {
      await need().extraWork.create({ ...input, jobId });
      return done();
    },
    update: async (id, patch) => {
      await need().extraWork.update(id, patch);
      return done();
    },
    remove: async (id) => {
      await need().extraWork.remove(id);
      await forgetStart(id);
      return done();
    },
    addPhoto: async (input) => {
      const l = need();
      const localUri = await persistOutboxAttachment(input.sourceUri, "jpg");
      await l.photos.add({
        jobId,
        uploadedBy: input.uploadedBy,
        photoType: input.photoType,
        localUri,
        extraWorkId: input.entryId,
        dependsOn: await l.extraWork.pendingInsert(input.entryId),
      });
      return done();
    },
    addMaterial: async (input) => {
      await need().extraWork.addMaterial({ ...input, jobId });
      return done();
    },
    removeMaterial: async (id) => {
      await need().extraWork.removeMaterial(id);
      return done();
    },
    addDocket: async (input) => {
      const photoLocalPath = await persistOutboxAttachment(input.sourceUri, "jpg");
      await need().extraWork.queueDocket({ jobId, entryId: input.entryId, photoLocalPath });
      return done();
    },
    start: async ({ entryId, staffId }) => {
      const open = await openClock(staffId);
      const { memory } = await need().extraWork.start({ entryId, jobId, staffId, open });
      if (memory) await rememberStart(entryId, memory);
      return done();
    },
    finish: async ({ entryId, staffId }) => {
      const open = await openClock(staffId);
      await need().extraWork.finish({ entryId, jobId, staffId, open, memory: await loadStart(entryId) });
      await forgetStart(entryId);
      return done();
    },
  };
}
