import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, MIN_TOUCH } from "../../lib/theme";
import { getOpenWorkEntryOnJob } from "../../lib/data/reads/clock";
import { useTimeClock } from "../../lib/data/hooks/useTimeClock";
import { onClockChanged } from "../../lib/clockEvents";
import { offerSitePinAfterClockOn } from "../../lib/sitePinOffer";
import { currentFix } from "../../lib/clockFix";
import { type BookingWindow } from "../../lib/bookings";
import { useClockOnTarget } from "./clock-on-stage-picker";
import { useRole } from "../../design/guards/useRole";
import { useExtraWorkEnabled } from "../../lib/data/hooks/useExtraWork";
import { loadSupplierOrders } from "../../lib/supplierOrders";
import { todaySteps, type StepKey, type TodayStep } from "../../lib/todaySteps";

// The Today card at the top of a job (Stage 6, 31 Oct 2026): the day's steps
// in order, each ticked from what's already recorded (lib/todaySteps.ts), with
// one big button per step — the crew are outdoors, often in gloves. Clock on
// happens right here; every other step jumps to the tab that does it.

type Tab = "time" | "orders" | "photos" | "notes" | "signature";

const STEP_TAB: Record<StepKey, Tab | null> = {
  clock: null,
  materials: "orders",
  deliveries: "orders",
  progress: "photos",
  finish: "signature",
};

const BUTTON: Record<StepKey, string> = {
  clock: "Clock on",
  materials: "Order",
  deliveries: "Orders",
  progress: "Add photo",
  finish: "Sign off",
};

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
}

export function JobTodayCard({
  jobId,
  currentUserId,
  signedOff,
  multiDay = false,
  scheduledCostCenterId,
  myBookings,
  onGo,
  autoClockOn = false,
}: {
  jobId: string;
  currentUserId: string;
  signedOff: boolean;
  /** Not the job's last day: the last step is Finish for today, not Sign off. */
  multiDay?: boolean;
  scheduledCostCenterId: string | null;
  myBookings: (BookingWindow & { variation_id?: string | null })[] | null;
  onGo: (tab: Tab) => void;
  /** Opened from the home screen's Clock on (`?clockon=1`): press Clock on once, when ready. */
  autoClockOn?: boolean;
}) {
  const timeClock = useTimeClock();
  const role = useRole();
  // Extra work (0144, draft) replaces variations for technicians.
  const hideVariations = useExtraWorkEnabled() === true && role !== "office" && role !== "admin";
  const { chooseClockOn, sheet: stageSheet } = useClockOnTarget(jobId, currentUserId, { hideVariations });
  const [clockedInSince, setClockedInSince] = useState<string | null>(null);
  const [orders, setOrders] = useState<{ status: string; deliveredAt?: string | null }[] | null>(null);
  const [clocking, setClocking] = useState(false);
  // The open-entry read has answered (so "not clocked on" is known, not assumed).
  const [clockKnown, setClockKnown] = useState(false);
  const autoClockOnUsed = useRef(false);

  const refresh = useCallback(async () => {
    const open = await getOpenWorkEntryOnJob(currentUserId, jobId).catch(() => null);
    setClockedInSince(open?.clockInIso ?? null);
    setClockKnown(true);
    // Online only, like the Orders tab; offline the step says so.
    loadSupplierOrders(jobId)
      .then((s) => setOrders(s.orders))
      .catch(() => setOrders(null));
  }, [currentUserId, jobId]);

  useEffect(() => {
    void refresh();
    return onClockChanged(() => void refresh());
  }, [refresh]);

  async function clockOn() {
    if (clocking || !timeClock.ready) return;
    setClocking(true);
    try {
      // The same cost centre as the Time tab: the booking covering now, then
      // the nearest one today, then the job's — and with none of those and
      // several open stages, it asks (never a completed stage).
      // The job's open variations are offered too (0120, draft).
      const pick = await chooseClockOn(myBookings, scheduledCostCenterId);
      if (pick === undefined) return; // cancelled the picker
      const fix = await currentFix(3000);
      await timeClock.clockIn({
        jobId,
        staffId: currentUserId,
        costCenterId: pick.costCenterId,
        variationId: pick.variationId,
        newVariation: pick.newVariation,
        fix,
      });
      setClockedInSince(new Date().toISOString());
      // No map pin on this site? Offer to save this fix (asks, once per job).
      void offerSitePinAfterClockOn(jobId, fix);
    } catch (e: any) {
      Alert.alert("Clock on failed", e?.message ?? "Try again from the Time tab.");
    } finally {
      setClocking(false);
    }
  }

  // From the home screen's Clock on: once, after the open-entry read and once
  // the clock writer and the booking list are ready (the picker needs them).
  // Already clocked on here: nothing to do.
  useEffect(() => {
    if (!autoClockOn || autoClockOnUsed.current || !clockKnown || !timeClock.ready || myBookings === null) return;
    autoClockOnUsed.current = true;
    if (!clockedInSince) void clockOn();
    // clockOn reads current state; this effect only decides when to press it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoClockOn, clockKnown, timeClock.ready, myBookings, clockedInSince]);

  const steps = todaySteps({ clockedInSince, orders, signedOff, multiDay, formatTime });

  function press(step: TodayStep) {
    if (step.key === "clock") void clockOn();
    else {
      const tab = STEP_TAB[step.key];
      if (tab) onGo(tab);
    }
  }

  return (
    <View style={styles.card}>
      {stageSheet}
      <Text style={styles.heading}>Today</Text>
      {steps.map((step, n) => {
        const done = step.state === "done";
        const next = step.state === "next";
        // A done clock-on has nothing to press; a done step elsewhere still opens its tab.
        const showButton = !(step.key === "clock" && done) && !(step.key === "finish" && done);
        return (
          <View key={step.key} style={[styles.row, next && styles.rowNext]}>
            <View style={[styles.badge, done ? styles.badgeDone : next ? styles.badgeNext : styles.badgeTodo]}>
              {done ? (
                <Ionicons name="checkmark" size={18} color="#fff" />
              ) : (
                <Text style={[styles.badgeText, next && { color: "#fff" }]}>{n + 1}</Text>
              )}
            </View>
            <View style={styles.text}>
              <Text style={[styles.title, done && styles.titleDone]}>{step.title}</Text>
              <Text style={styles.detail}>{step.detail}</Text>
            </View>
            {showButton && (
              <TouchableOpacity accessibilityRole="button"
                style={[styles.button, next ? styles.buttonNext : styles.buttonPlain]}
                onPress={() => press(step)}
                disabled={step.key === "clock" && clocking}
                accessibilityLabel={BUTTON[step.key]}
              >
                <Text style={[styles.buttonText, next && { color: "#fff" }]}>
                  {step.key === "clock" && clocking ? "…" : step.key === "finish" && multiDay ? "Finish day" : BUTTON[step.key]}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { margin: 16, marginBottom: 0, padding: 12, borderRadius: 12, backgroundColor: "#fff", borderWidth: 1, borderColor: colors.border, gap: 6 },
  heading: { fontSize: 13, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 8 },
  rowNext: { backgroundColor: "#eff6ff" },
  badge: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  badgeDone: { backgroundColor: colors.green600 },
  badgeNext: { backgroundColor: colors.blue600 },
  badgeTodo: { backgroundColor: colors.slate100 },
  badgeText: { fontSize: 14, fontWeight: "700", color: colors.slate500 },
  text: { flex: 1 },
  title: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  titleDone: { color: colors.slate500 },
  detail: { fontSize: 12, color: colors.slate500, marginTop: 1 },
  button: { minWidth: 92, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 10, alignItems: "center", minHeight: MIN_TOUCH, justifyContent: "center" },
  buttonNext: { backgroundColor: colors.blue600 },
  buttonPlain: { backgroundColor: colors.slate100 },
  buttonText: { fontSize: 15, fontWeight: "700", color: colors.slate700 },
});
