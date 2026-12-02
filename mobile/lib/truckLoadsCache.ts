import AsyncStorage from "@react-native-async-storage/async-storage";
import type { TruckLoadsState } from "./truckLoads";
import type { TodaysRunState } from "./todaysRun";

// The last Truck loads section / Today's run answer, kept on the phone so the
// driver can open them with no signal and keep logging loads into the outbox
// (UX audit, Dec 2026). Names and quantities only: an office answer's
// `pricing` is dropped before it is stored, so no price is ever kept here.

type ReadyLoads = Extract<TruckLoadsState, { ready: true }>;
type ReadyRun = Extract<TodaysRunState, { ready: true }>;

const LOADS_KEY = (userId: string, jobId: string) => `truck-loads:v1:${userId}:${jobId}`;
const RUN_KEY = (userId: string) => `todays-run:v1:${userId}`;

export interface Cached<T> {
  savedAt: number;
  value: T;
}

/** The view without the office's prices. */
export function moneyFreeLoads(view: ReadyLoads): ReadyLoads {
  const { pricing: _pricing, ...rest } = view;
  void _pricing;
  return { ...rest, isOffice: false };
}

async function put<T>(key: string, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // Best-effort: without it the screen just needs signal, as before.
  }
}

async function get<T>(key: string): Promise<Cached<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cached<T>;
    return parsed && typeof parsed.savedAt === "number" && parsed.value ? parsed : null;
  } catch {
    return null;
  }
}

export const saveLoadsOffline = (userId: string, jobId: string, view: ReadyLoads) => put(LOADS_KEY(userId, jobId), moneyFreeLoads(view));
export const loadLoadsOffline = (userId: string, jobId: string) => get<ReadyLoads>(LOADS_KEY(userId, jobId));

/** Today's run only counts for the day it was read. */
export const saveRunOffline = (userId: string, run: ReadyRun) => put(RUN_KEY(userId), run);
export async function loadRunOffline(userId: string, todayKey: string): Promise<Cached<ReadyRun> | null> {
  const c = await get<ReadyRun>(RUN_KEY(userId));
  return c && c.value.date === todayKey ? c : null;
}

/** "Offline — showing what was loaded at 7:42 am." */
export function offlineNote(savedAt: number): string {
  const t = new Date(savedAt).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
  return `No signal — showing what was loaded at ${t}. New loads are saved on your phone and sent when you have signal.`;
}
