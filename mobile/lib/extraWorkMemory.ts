import AsyncStorage from "@react-native-async-storage/async-storage";
import type { StartMemory } from "./extraWorkClock";

// What extra work's Start did to the clock, kept on the phone until Finish
// (lib/extraWorkClock.ts): which entry it clocked on, and whether the person was
// clocked on to the job before. Per extra work entry; pruned after 14 days.

const KEY = "extra-work-clock:v1";
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

type Stored = Record<string, StartMemory & { at: number }>;

export function parseMemory(raw: string | null, now: number): Stored {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw) as Stored;
    if (!data || typeof data !== "object") return {};
    const out: Stored = {};
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v.timeEntryId !== "string" || typeof v.wasClockedOn !== "boolean") continue;
      if (typeof v.at !== "number" || now - v.at > MAX_AGE_MS) continue;
      out[k] = { timeEntryId: v.timeEntryId, wasClockedOn: v.wasClockedOn, costCenterId: v.costCenterId ?? null, at: v.at };
    }
    return out;
  } catch {
    return {};
  }
}

export async function rememberStart(entryId: string, memory: StartMemory): Promise<void> {
  try {
    const now = Date.now();
    const all = parseMemory(await AsyncStorage.getItem(KEY), now);
    all[entryId] = { ...memory, at: now };
    await AsyncStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Finish then goes back to the stage (the safe default).
  }
}

export async function loadStart(entryId: string): Promise<StartMemory | null> {
  try {
    const m = parseMemory(await AsyncStorage.getItem(KEY), Date.now())[entryId];
    return m ? { timeEntryId: m.timeEntryId, wasClockedOn: m.wasClockedOn, costCenterId: m.costCenterId } : null;
  } catch {
    return null;
  }
}

export async function forgetStart(entryId: string): Promise<void> {
  try {
    const all = parseMemory(await AsyncStorage.getItem(KEY), Date.now());
    delete all[entryId];
    await AsyncStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}
