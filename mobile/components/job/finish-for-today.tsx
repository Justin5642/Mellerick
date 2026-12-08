import { useState } from "react";
import { View, Text, StyleSheet, TextInput, TouchableOpacity } from "react-native";
import { colors } from "../../lib/theme";
import { useSignoff } from "../../lib/data/hooks/useSignoff";
import { userMessage } from "../../lib/userMessage";
import { toast } from "../Toast";
import { dateKeyInBusinessTZ } from "../../lib/date";
import {
  RETURN_REASONS,
  RETURN_REASON_LABELS,
  nextWorkingDay,
  validateReturnRequest,
  wantedOnLabel,
  PO_NEEDED_LABEL,
  type ReturnReason,
} from "../../lib/returnVisit";

// End of a day on a multi-day job (Justin, 4 Nov 2026: "how do we have a sign
// off for multi day jobs rather than signing the job as complete"). A short
// note of what was done and what's left, and the clock stops. The job stays
// open. It never marks a stage complete (Justin, 22 Nov 2026: "They could be
// going back to that cost centre tomorrow") — that is the Stage / job
// complete step. Works with no signal: the note queues on the phone.
//
// "Someone needs to come back" (Justin, 4 Dec 2026; 0138, a draft until
// applied): a reason, the day wanted and a note go to the office, who get a
// push and book the return. Queued like the note, so it works offline.

export function FinishForToday({
  jobId,
  currentUserId,
  onFinished,
  beforeFinish,
  afterFinish,
}: {
  jobId: string;
  currentUserId: string;
  onFinished?: () => void;
  /** A sentence when something must be done first (blocks the finish), else null. */
  beforeFinish?: () => string | null;
  /** Runs after the day is recorded (e.g. queue the repair report). */
  afterFinish?: () => Promise<void>;
}) {
  const signoff = useSignoff();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ clockedOut: boolean; returnAsked: boolean } | null>(null);
  const [comeBack, setComeBack] = useState(false);
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const today = dateKeyInBusinessTZ(new Date());
  const day1 = nextWorkingDay(today);
  const day2 = nextWorkingDay(day1);
  const [wantedOn, setWantedOn] = useState<string | null>(day1);
  const [returnNote, setReturnNote] = useState("");
  const [returnError, setReturnError] = useState<string | null>(null);
  const [poNeeded, setPoNeeded] = useState(false);
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);

  async function finish() {
    if (saving || !signoff.ready) return;
    // What the job needs first (a camera report, a repair report — ../../lib/finishChecks.ts).
    const blocked = beforeFinish?.() ?? null;
    if (blocked) {
      setReturnError(null);
      setBlockedMsg(blocked);
      return;
    }
    setBlockedMsg(null);
    let returnVisit: { reason: string; wantedOn: string | null; note: string | null; poNeeded: boolean } | null = null;
    if (comeBack) {
      const v = validateReturnRequest({ reason: reason, wantedOn, note: returnNote, poNeeded });
      if (!v.ok) {
        setReturnError(v.error);
        return;
      }
      returnVisit = { reason: v.reason, wantedOn: v.wantedOn, note: v.note, poNeeded: v.poNeeded };
    }
    setReturnError(null);
    setSaving(true);
    try {
      const result = await signoff.finishForToday({ jobId, staffId: currentUserId, note, stages: [], returnVisit });
      await afterFinish?.().catch(() => {});
      setDone({ clockedOut: result.clockedOut, returnAsked: !!returnVisit });
      onFinished?.();
    } catch (e) {
      toast.error(`Not saved: ${userMessage(e, "Try again.")}`);
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <View style={styles.doneCard}>
        <Text style={styles.doneTitle}>✅ Finished for today</Text>
        <Text style={styles.doneSubtitle}>
          {done.clockedOut ? "You've been clocked off. " : ""}The job stays open for tomorrow.
        </Text>
        {done.returnAsked ? <Text style={styles.doneSubtitle}>The office has been told someone needs to come back.</Text> : null}
      </View>
    );
  }

  return (
    <View>
      <Text style={styles.label}>{"What got done today, and what's left?"}</Text>
      <TextInput
        style={[styles.input, styles.textArea]}
        value={note}
        onChangeText={setNote}
        placeholder="e.g. Sewer laid to the boundary. Hook-up tomorrow."
        placeholderTextColor={colors.slate400}
        multiline
      />

      <TouchableOpacity
        accessibilityRole="switch"
        accessibilityState={{ checked: comeBack }}
        style={[styles.toggle, comeBack && styles.toggleOn]}
        onPress={() => setComeBack((v) => !v)}
      >
        <Text style={[styles.toggleText, comeBack && styles.toggleTextOn]}>
          {comeBack ? "☑" : "☐"}  Someone needs to come back
        </Text>
      </TouchableOpacity>

      {comeBack ? (
        <View>
          <Text style={styles.label}>Why?</Text>
          <View style={styles.chips}>
            {RETURN_REASONS.map((r) => (
              <TouchableOpacity
                key={r}
                accessibilityRole="radio"
                accessibilityState={{ selected: reason === r }}
                style={[styles.chip, reason === r && styles.chipOn]}
                onPress={() => setReason(r)}
              >
                <Text style={[styles.chipText, reason === r && styles.chipTextOn]}>{RETURN_REASON_LABELS[r]}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity
            accessibilityRole="switch"
            accessibilityState={{ checked: poNeeded }}
            style={[styles.toggle, poNeeded && styles.toggleOn]}
            onPress={() => setPoNeeded((v) => !v)}
          >
            <Text style={[styles.toggleText, poNeeded && styles.toggleTextOn]}>
              {poNeeded ? "☑" : "☐"}  {PO_NEEDED_LABEL}
            </Text>
          </TouchableOpacity>
          <Text style={styles.label}>When?</Text>
          <View style={styles.chips}>
            {[day1, day2, null].map((d) => (
              <TouchableOpacity
                key={d ?? "unsure"}
                accessibilityRole="radio"
                accessibilityState={{ selected: wantedOn === d }}
                style={[styles.chip, wantedOn === d && styles.chipOn]}
                onPress={() => setWantedOn(d)}
              >
                <Text style={[styles.chipText, wantedOn === d && styles.chipTextOn]}>{wantedOnLabel(d)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.label}>{reason === "other" ? "What's needed? (required)" : "Anything the office should know?"}</Text>
          <TextInput
            style={[styles.input, styles.textArea]}
            value={returnNote}
            onChangeText={setReturnNote}
            placeholder="e.g. Need the excavator back for the last 10 m"
            placeholderTextColor={colors.slate400}
            maxLength={500}
            multiline
          />
          {returnError ? <Text style={styles.error}>{returnError}</Text> : null}
        </View>
      ) : null}

      {blockedMsg ? (
        <Text style={styles.error} accessibilityRole="alert">
          {blockedMsg}
        </Text>
      ) : null}
      <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={finish} disabled={saving}>
        <Text style={styles.buttonText}>{saving ? "Saving..." : "Finish for today"}</Text>
      </TouchableOpacity>
      <Text style={styles.hint}>{"Records today and clocks you off. No stage is marked complete — use Stage / job complete when a stage is finished."}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: "600", color: colors.slate700, marginBottom: 6, marginTop: 12 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    backgroundColor: colors.card,
    color: colors.slate900,
  },
  textArea: { minHeight: 80, textAlignVertical: "top" },
  toggle: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, minHeight: 48, justifyContent: "center", paddingHorizontal: 12, marginTop: 16, backgroundColor: colors.card },
  toggleOn: { borderColor: colors.blue600 },
  toggleText: { fontSize: 15, fontWeight: "600", color: colors.slate700 },
  toggleTextOn: { color: colors.blue600 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 22, minHeight: 44, justifyContent: "center", paddingHorizontal: 14, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  chipText: { fontSize: 14, color: colors.slate700 },
  chipTextOn: { color: "#fff", fontWeight: "600" },
  error: { fontSize: 13, color: colors.red600, marginTop: 6 },
  hint: { fontSize: 12, color: colors.slate500, marginTop: 6 },
  button: { backgroundColor: colors.blue600, borderRadius: 10, paddingVertical: 14, alignItems: "center", marginTop: 16 },
  buttonText: { color: "#fff", fontWeight: "600", fontSize: 15 },
  doneCard: { backgroundColor: colors.green100, borderRadius: 12, padding: 20, alignItems: "center", marginTop: 12 },
  doneTitle: { fontSize: 16, fontWeight: "700", color: colors.green600 },
  doneSubtitle: { fontSize: 13, color: colors.green600, marginTop: 6, textAlign: "center" },
});
