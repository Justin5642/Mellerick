// "On the clock 2h 05m — Job 1234 · since 7:02 am" on every technician screen while they are
// clocked on, with Clock off one tap away (UX audit, Dec 2026). Shown above
// the technician tab bar (My Jobs, Search, Backflow) and on the job screen.
//
// Reads the technician's own open WORK entries (lib/data/reads/clock.ts —
// local first, money-free: no hours, no rates) and re-reads them whenever the
// outbox changes, the app comes back to the front, or every 30 s. Clock off
// goes through the same outbox write as the Time tab (useTimeClock), so it
// works offline; the banner hides that entry at once instead of waiting for
// the sync to come back.

import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useAuth } from "../lib/auth-context";
import { useDataLayer } from "../lib/data/DataProvider";
import { listMyOpenWorkEntries, type MyOpenWorkEntry } from "../lib/data/reads/clock";
import { useTimeClock } from "../lib/data/hooks/useTimeClock";
import { currentFix } from "../lib/clockFix";
import { userMessage, QUEUED_MESSAGE } from "../lib/userMessage";
import { toast } from "./Toast";
import { colors } from "../lib/theme";

// Entries clocked off on this phone that the mirror may still show as open
// until the write syncs back. Module-level so every banner agrees.
const clockedOffHere = new Set<string>();

/** Hide an entry clocked off elsewhere on this phone (non-job clock-on closes job time). */
export function markClockedOffHere(entryId: string): void {
  clockedOffHere.add(entryId);
}

/** "7:02 am" in Melbourne time. */
export function clockTimeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
}

/** "2h 05m", "45m", "0m" — time on the clock so far (never negative). */
export function elapsedLabel(clockInIso: string, nowMs: number = Date.now()): string {
  const mins = Math.max(0, Math.floor((nowMs - new Date(clockInIso).getTime()) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/**
 * "On the clock 2h 05m — Job 1234 · since 7:02 am" (the newest open entry;
 * "+1 more" when several). How long, which job, since when (second UX review).
 */
export function clockedOnText(entries: readonly MyOpenWorkEntry[], nowMs: number = Date.now()): string | null {
  if (entries.length === 0) return null;
  const e = entries[0];
  const job = e.jobNumber != null ? `Job ${e.jobNumber}` : e.title || "a job";
  const more = entries.length > 1 ? ` (+${entries.length - 1} more)` : "";
  return `On the clock ${elapsedLabel(e.clockInIso, nowMs)} — ${job}${more} · since ${clockTimeLabel(e.clockInIso)}`;
}

export function ClockedOnBanner({ hideForJobId }: { hideForJobId?: string } = {}) {
  const { profile } = useAuth();
  const layer = useDataLayer();
  const router = useRouter();
  const timeClock = useTimeClock();
  const [entries, setEntries] = useState<MyOpenWorkEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const staffId = profile?.id ?? null;
  const isTech = profile?.role === "technician";

  const load = useCallback(async () => {
    if (!staffId) return;
    try {
      const rows = await listMyOpenWorkEntries(staffId);
      setEntries(rows.filter((r) => !clockedOffHere.has(r.entryId)));
    } catch {
      // A banner isn't worth an error; the next refresh tries again.
    }
  }, [staffId]);

  useEffect(() => {
    if (!isTech || !staffId) return;
    void load();
    const offChange = layer?.outbox.onChange(() => void load());
    const sub = AppState.addEventListener("change", (s) => s === "active" && void load());
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      offChange?.();
      sub.remove();
      clearInterval(timer);
    };
  }, [isTech, staffId, layer, load]);

  if (!isTech) return null;
  const shown = hideForJobId ? entries.filter((e) => e.jobId !== hideForJobId) : entries;
  const text = clockedOnText(shown);
  if (!text) return null;
  const entry = shown[0];

  function clockOff() {
    const label = entry.jobNumber != null ? `job ${entry.jobNumber}` : "this job";
    Alert.alert("Clock off?", `Clock off ${label} now?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clock off",
        onPress: async () => {
          setBusy(true);
          try {
            const res = await timeClock.clockOut({ entryId: entry.entryId, clockInIso: entry.clockInIso, fix: await currentFix(3000) });
            clockedOffHere.add(entry.entryId);
            setEntries((prev) => prev.filter((e) => e.entryId !== entry.entryId));
            toast.success(res.synced ? "Clocked off." : `Clocked off. ${QUEUED_MESSAGE}`);
          } catch (e) {
            toast.error(userMessage(e, "Couldn't clock off. Try again from the job's Time tab."));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <View style={styles.bar} accessibilityRole="summary">
      <Pressable
        style={styles.textWrap}
        onPress={() => router.push(`/job/${entry.jobId}?tab=time`)}
        accessibilityRole="button"
        accessibilityLabel={`${text}. Open the job`}
      >
        <Ionicons name="time" size={20} color="#fff" />
        <Text style={styles.text} numberOfLines={2} maxFontSizeMultiplier={1.3}>
          {text}
        </Text>
      </Pressable>
      <Pressable
        style={[styles.offBtn, busy && styles.offBtnBusy]}
        onPress={clockOff}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Clock off"
      >
        <Text style={styles.offText} maxFontSizeMultiplier={1.3}>
          {busy ? "…" : "Clock off"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#15803d", paddingHorizontal: 12, paddingVertical: 6, minHeight: 56 },
  textWrap: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  text: { flex: 1, color: "#fff", fontSize: 15, fontWeight: "700" },
  offBtn: { minHeight: 44, minWidth: 96, paddingHorizontal: 14, borderRadius: 10, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  offBtnBusy: { opacity: 0.6 },
  offText: { color: colors.red600, fontSize: 15, fontWeight: "800" },
});
