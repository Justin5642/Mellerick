import React, { createContext, useContext, useEffect, useState } from "react";
import { AppState } from "react-native";
import { SqliteOutboxStore } from "./outbox/sqliteStore";
import { supabaseGateway, apiBridge } from "./gateway.supabase";
import { supabase } from "../supabase";
import { netInfoConnectivity } from "./net/connectivity";
import { createDataLayer, type DataLayer } from "./createDataLayer";
import { currentOpenNonJob, markNonJobClockedOff } from "./nonJobOpen";
import { reportDeadLetter, reportSyncError } from "../monitoring";
import { getOutboxOwner, onOutboxOwnerChange } from "./outboxOwner";
import { replayBackgroundClockQueue } from "../backgroundClockTask";

// Nullable while the SQLite outbox opens (a few ms on cold start). Consumers
// guard on null; write hooks stay disabled until the layer is ready.
const DataContext = createContext<DataLayer | null>(null);

// App-root provider: opens the durable outbox, wires the real Supabase gateway /
// api-bridge / connectivity into the offline stack, and starts the sync engine
// (which drains anything queued while the app was closed, then on every
// reconnect). Stops the engine on unmount.
export function DataProvider({ children }: { children: React.ReactNode }) {
  const [layer, setLayer] = useState<DataLayer | null>(null);

  useEffect(() => {
    let cancelled = false;
    let built: DataLayer | undefined;
    const unsubscribers: (() => void)[] = [];
    (async () => {
      const store = await SqliteOutboxStore.open();
      if (cancelled) return;
      built = createDataLayer({
        store,
        gateway: supabaseGateway,
        api: apiBridge,
        connectivity: netInfoConnectivity,
        // A background drain failing is ordinary — offline, an expired token, or
        // a handle torn down by a dev reload. Without a sink it would surface as
        // an unhandled rejection, i.e. a full-screen red box over a working app.
        // The queue is durable, so the next drain picks the work back up.
        // Reported (once per distinct failure, no-op without a Sentry DSN) so a
        // drain that fails for a REAL reason is not invisible to the office.
        onSyncError: (e) => {
          if (__DEV__) console.warn("[sync] drain failed:", e);
          reportSyncError(e, "sync-engine");
        },
        // A write that exhausted its retries. Tags only, never the payload.
        onDeadLetter: reportDeadLetter,
        // Q4: after a long offline workday the access token has expired. Refresh
        // it BEFORE replaying queued writes, so the reconnect drain doesn't race
        // the background refresh and 401 every op. getSession() is a no-op read
        // when the token is still valid, and refreshes it when it isn't.
        ensureSession: () => supabase.auth.getSession(),
        // Ops are stamped with, and only replayed for, the signed-in user.
        owner: getOutboxOwner,
        // A job clock-on closes open non-job time at the same instant (0145, a draft).
        findOpenNonJob: (staffId) => currentOpenNonJob(staffId, built?.outbox ?? null),
        onNonJobClosed: (_staffId, entryId) => markNonJobClockedOff(entryId),
        // Back from the pocket: drain. Connectivity never changed, so nothing
        // else would until the next mutation.
        onForeground: (cb) => {
          const sub = AppState.addEventListener("change", (state) => {
            if (state === "active") cb();
          });
          return () => sub.remove();
        },
      });
      const layer = built;
      // The owner is unknown for the first few ms of a cold start (auth reads
      // the stored session asynchronously), so the start-up drain selects
      // nothing; drain again the moment they are known, and on any change of
      // user.
      unsubscribers.push(onOutboxOwnerChange(() => layer.engine.requestDrain()));
      // The background auto-clock's queued arrivals/departures ride on the same
      // triggers as the outbox: whenever a drain settles, replay them too.
      // Never throws.
      unsubscribers.push(layer.engine.onSettled(() => void replayBackgroundClockQueue()));
      built.engine.start();
      setLayer(built);
    })().catch((e) => {
      // Opening the durable outbox failed. Leaving this uncaught would put a red
      // box over the whole app; instead the layer stays null, which every write
      // hook already treats as "not ready".
      if (__DEV__) console.warn("[data] outbox unavailable, offline writes disabled:", e);
    });
    return () => {
      cancelled = true;
      for (const unsubscribe of unsubscribers) unsubscribe();
      built?.engine.stop();
    };
  }, []);

  return <DataContext.Provider value={layer}>{children}</DataContext.Provider>;
}

// The wired stack, or null while still initializing.
export function useDataLayer(): DataLayer | null {
  return useContext(DataContext);
}
