import { useCallback, useEffect, useState } from "react";
import { useDataLayer } from "../DataProvider";
import { useFlush } from "./useFlush";
import { queuedTruckLoads, type QueuedTruckLoad } from "../../truckLoadQueue";
import type { QueueLoadInput } from "../repositories/truckLoads";

/**
 * Truck loads waiting in the outbox, by job, and a way to queue one (UX audit,
 * Dec 2026). `add` resolves `{ synced }`: true once the outbox drained it.
 */
export function useQueuedTruckLoads() {
  const layer = useDataLayer();
  const flush = useFlush();
  const [queued, setQueued] = useState<Map<string, QueuedTruckLoad[]>>(new Map());

  useEffect(() => {
    if (!layer) return;
    let live = true;
    const read = () => {
      layer.outbox
        .snapshot()
        .then((ops) => live && setQueued(queuedTruckLoads(ops)))
        .catch(() => {});
    };
    read();
    const off = layer.outbox.onChange(read);
    return () => {
      live = false;
      off();
    };
  }, [layer]);

  const add = useCallback(
    async (jobId: string, load: QueueLoadInput, truckName: string | null) => {
      if (!layer) throw new Error("The app is still starting — try again in a moment.");
      await layer.truckLoads.queueAdd(jobId, load, truckName);
      return { synced: await flush() };
    },
    [layer, flush]
  );

  return { queued, add, ready: !!layer };
}
