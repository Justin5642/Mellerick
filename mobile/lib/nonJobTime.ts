import AsyncStorage from "@react-native-async-storage/async-storage";

// Non-job time on the phone (0145 — a draft, not applied yet): yard / loading,
// travel not to a job, supplier pickups, rework, training, vehicle upkeep —
// time that's paid but isn't on a job, kept out of the job clock so job hours
// stay true. The codes are the web's (lib/hours-gap.ts NON_JOB_CODES), copied
// below and pinned by tests/unit/non-job-time-mirror.test.ts. No money.

export const NON_JOB_CODES = [
  { code: "yard_loading", label: "Yard / loading" },
  { code: "travel", label: "Travel (not to a job)" },
  { code: "supplier_pickup", label: "Supplier pickup" },
  { code: "rework_warranty", label: "Rework / warranty" },
  { code: "training_toolbox", label: "Training / toolbox" },
  { code: "vehicle_maintenance", label: "Vehicle / plant maintenance" },
] as const;

export type NonJobCode = (typeof NON_JOB_CODES)[number]["code"];

export function nonJobLabel(code: string): string {
  return NON_JOB_CODES.find((c) => c.code === code)?.label ?? code;
}

export function isNonJobCode(code: unknown): code is NonJobCode {
  return typeof code === "string" && NON_JOB_CODES.some((c) => c.code === code);
}

/** The person's open non-job entry. */
export interface OpenNonJob {
  id: string;
  code: string;
  clockInIso: string;
}

/** "On non-job time: Yard / loading · since 7:02 am" */
export function nonJobBannerText(open: OpenNonJob): string {
  const since = new Date(open.clockInIso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
  return `On non-job time: ${nonJobLabel(open.code)} · since ${since}`;
}

// A clock-on queued offline isn't in the mirror until it syncs. The phone
// remembers it (per user) so the banner and Clock off survive a restart; the
// screen keeps it only while its insert is still queued.
const KEY = "nonJobOpen:";

export async function rememberOpenNonJob(staffId: string, open: OpenNonJob): Promise<void> {
  await AsyncStorage.setItem(KEY + staffId, JSON.stringify(open));
}

export async function forgetOpenNonJob(staffId: string): Promise<void> {
  await AsyncStorage.removeItem(KEY + staffId);
}

export async function recalledOpenNonJob(staffId: string): Promise<OpenNonJob | null> {
  const raw = await AsyncStorage.getItem(KEY + staffId);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as OpenNonJob;
    return v && typeof v.id === "string" && typeof v.clockInIso === "string" && typeof v.code === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * What the banner shows: the mirror's / server's open entry, else the one
 * clocked on here while its insert is still queued. Entries clocked off here
 * (not yet synced back) are hidden.
 */
export function openNonJobToShow(read: OpenNonJob | null, remembered: OpenNonJob | null, rememberedStillQueued: boolean, clockedOffHere: ReadonlySet<string>): OpenNonJob | null {
  if (read && !clockedOffHere.has(read.id)) return read;
  if (remembered && rememberedStillQueued && !clockedOffHere.has(remembered.id)) return remembered;
  return null;
}
