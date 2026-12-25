import AsyncStorage from "@react-native-async-storage/async-storage";
import { probeExtraWorkSwitchedOn } from "./data/reads/extraWork";

// Is extra work switched on (0144 — a draft, not applied yet — is in)? Learnt from the mirror or the
// server and remembered on the phone, so an offline start still knows. Unknown
// and never learnt → false: today's screens (Variations for technicians).

const KEY = "extra-work-switched-on:v1";
let known: boolean | null = null;

/** Test seam. */
export function resetExtraWorkSwitchForTests(): void {
  known = null;
}

export async function extraWorkSwitchedOn(): Promise<boolean> {
  if (known === true) return true;
  const answer = await probeExtraWorkSwitchedOn();
  if (answer !== null) {
    known = answer;
    await AsyncStorage.setItem(KEY, answer ? "1" : "0").catch(() => {});
    return answer;
  }
  if (known !== null) return known;
  const saved = await AsyncStorage.getItem(KEY).catch(() => null);
  known = saved === "1" ? true : saved === "0" ? false : null;
  return known ?? false;
}
