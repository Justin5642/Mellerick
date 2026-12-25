// My Jobs → Non-job time (0145 — a draft, not applied yet). A technician picks
// what they're doing (yard / loading, supplier pickup, …) and clocks on to it;
// while on it the screen says "On non-job time: Yard / loading · since 7:02 am"
// with Clock off. Clocking on here clocks off any open job time at the same
// moment, and a job clock-on ends non-job time (the repository's interlock).
// Through the outbox — works offline. No money anywhere.

import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../lib/auth-context";
import { useDataLayer } from "../../lib/data/DataProvider";
import { useFlush } from "../../lib/data/hooks/useFlush";
import { listMyOpenWorkEntries } from "../../lib/data/reads/clock";
import { currentOpenNonJob, markNonJobClockedOff, notifyNonJobChanged, onNonJobChanged } from "../../lib/data/nonJobOpen";
import { NON_JOB_CODES, forgetOpenNonJob, nonJobBannerText, rememberOpenNonJob, type NonJobCode, type OpenNonJob } from "../../lib/nonJobTime";
import { endNonJobTime, startNonJobTime, type NonJobDeps } from "../../lib/nonJobActions";
import { notifyClockChanged, onClockChanged } from "../../lib/clockEvents";
import { markClockedOffHere } from "../ClockedOnBanner";
import { SheetCancelButton } from "../ModalClose";
import { toast } from "../Toast";
import { userMessage, QUEUED_MESSAGE } from "../../lib/userMessage";
import { colors, MIN_TOUCH, MAIN_ACTION_HEIGHT } from "../../lib/theme";

export function NonJobTimeControl() {
  const { profile } = useAuth();
  const layer = useDataLayer();
  const flush = useFlush();
  const staffId = profile?.id ?? null;
  const isTech = profile?.role === "technician";
  const [open, setOpen] = useState<OpenNonJob | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!staffId) return;
    setOpen(await currentOpenNonJob(staffId, layer?.outbox ?? null));
  }, [staffId, layer]);

  useEffect(() => {
    if (!isTech || !staffId) return;
    void load();
    const offA = onNonJobChanged(() => void load());
    const offB = onClockChanged(() => void load());
    const offC = layer?.outbox.onChange(() => void load());
    const sub = AppState.addEventListener("change", (s) => s === "active" && void load());
    return () => {
      offA();
      offB();
      offC?.();
      sub.remove();
    };
  }, [isTech, staffId, layer, load]);

  if (!isTech || !staffId || !layer) return null;

  const deps: NonJobDeps = {
    clockOffJob: (i) => layer.timeEntries.clockOut(i),
    clockOnNonJob: (i) => layer.nonJobTime.clockOn(i),
    clockOffNonJob: (i) => layer.nonJobTime.clockOff(i),
    remember: rememberOpenNonJob,
    forget: forgetOpenNonJob,
  };

  async function start(code: NonJobCode) {
    setPicking(false);
    setBusy(true);
    try {
      const work = await listMyOpenWorkEntries(staffId!).catch(() => []);
      const { open: started, closedJobEntries } = await startNonJobTime(deps, {
        staffId: staffId!,
        code,
        nowIso: new Date().toISOString(),
        openWork: work.map((w) => ({ entryId: w.entryId, clockInIso: w.clockInIso })),
        openNonJob: open,
      });
      if (open) markNonJobClockedOff(open.id);
      closedJobEntries.forEach(markClockedOffHere);
      setOpen(started);
      notifyClockChanged();
      notifyNonJobChanged();
      const synced = await flush();
      toast.success(`${closedJobEntries.length ? "Clocked off the job and on to " : "On "}${nonJobBannerText(started).replace(/^On non-job time: /, "")}.${synced ? "" : ` ${QUEUED_MESSAGE}`}`);
    } catch (e) {
      toast.error(userMessage(e, "Couldn't start non-job time. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function pick(code: NonJobCode) {
    void (async () => {
      const work = await listMyOpenWorkEntries(staffId!).catch(() => []);
      if (work.length === 0) return start(code);
      const job = work[0].jobNumber != null ? `job ${work[0].jobNumber}` : "your job";
      Alert.alert("Clock off the job?", `You're on the clock for ${job}. Non-job time clocks you off it now.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Clock off and start", onPress: () => void start(code) },
      ]);
    })();
  }

  async function stop() {
    if (!open) return;
    setBusy(true);
    try {
      await endNonJobTime(deps, { staffId: staffId!, open, nowIso: new Date().toISOString() });
      markNonJobClockedOff(open.id);
      setOpen(null);
      const synced = await flush();
      toast.success(synced ? "Clocked off non-job time." : `Clocked off non-job time. ${QUEUED_MESSAGE}`);
    } catch (e) {
      toast.error(userMessage(e, "Couldn't clock off. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {open ? (
        <View style={styles.banner} accessibilityRole="summary">
          <Ionicons name="time-outline" size={18} color="#b45309" />
          <Text style={styles.bannerText} numberOfLines={2}>
            {nonJobBannerText(open)}
          </Text>
          <Pressable onPress={stop} disabled={busy} style={styles.offBtn} accessibilityRole="button" accessibilityLabel="Clock off non-job time">
            <Text style={styles.offText}>{busy ? "…" : "Clock off"}</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => setPicking(true)} disabled={busy} style={styles.startBtn} accessibilityRole="button" accessibilityLabel="Non-job time — yard, supplier pickup, training">
          <Ionicons name="construct-outline" size={18} color={colors.blue600} />
          <Text style={styles.startText}>Non-job time</Text>
        </Pressable>
      )}
      <Modal visible={picking} transparent animationType="slide" onRequestClose={() => setPicking(false)}>
        <Pressable style={styles.backdrop} onPress={() => setPicking(false)} />
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>What are you doing?</Text>
          <Text style={styles.sheetHint}>Time that is paid but not on a job. Clock on to a job when you get there.</Text>
          {NON_JOB_CODES.map((c) => (
            <Pressable key={c.code} style={styles.option} onPress={() => pick(c.code)} accessibilityRole="button">
              <Text style={styles.optionText}>{c.label}</Text>
            </Pressable>
          ))}
          <SheetCancelButton onPress={() => setPicking(false)} />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 16, marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: "#fef3c7" },
  bannerText: { flex: 1, fontSize: 14, fontWeight: "600", color: "#92400e" },
  offBtn: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: 8, backgroundColor: "#b45309", alignItems: "center", justifyContent: "center" },
  offText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  startBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginHorizontal: 16, marginTop: 8, minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: "#fff" },
  startText: { fontSize: 14, fontWeight: "600", color: colors.blue600 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.3)" },
  sheet: { backgroundColor: "#fff", padding: 16, paddingBottom: 32, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 8 },
  sheetTitle: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  sheetHint: { fontSize: 14, color: "#475569", marginBottom: 4 },
  option: { minHeight: MAIN_ACTION_HEIGHT, justifyContent: "center", paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: "#e2e8f0" },
  optionText: { fontSize: 16, fontWeight: "600", color: "#0f172a" },
});
