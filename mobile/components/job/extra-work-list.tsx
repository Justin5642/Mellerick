import { useCallback } from "react";
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { colors, MAIN_ACTION_HEIGHT, MIN_TOUCH } from "../../lib/theme";
import { useExtraWork } from "../../lib/data/hooks/useExtraWork";
import { EXTRA_WORK_CREW_RULE, EXTRA_WORK_CREW_STATUS, isUnsent, type ExtraWorkStatus } from "../../lib/extraWork";
import { userMessage } from "../../lib/userMessage";

// The job's Extra work list (0144, draft) — the technician's section in place
// of Variations. One big button to record extra work, then everything already
// recorded on the job (their own and the crew's) with the crew's status words.
// Tapping your own unsent one picks it up where it was left. Never the words
// "variation" or "warranty", never money.

export function JobExtraWorkTab({ jobId, currentUserId }: { jobId: string; currentUserId: string }) {
  const router = useRouter();
  const ew = useExtraWork(jobId);
  const { reload } = ew;

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  const open = (entryId?: string) => router.push((entryId ? `/job/${jobId}/extra-work?entry=${entryId}` : `/job/${jobId}/extra-work`) as never);

  return (
    <View style={styles.wrap}>
      <Text style={styles.rule}>{EXTRA_WORK_CREW_RULE}</Text>
      <Pressable style={styles.main} onPress={() => open()} accessibilityRole="button" accessibilityLabel="Record extra work">
        <Ionicons name="add-circle-outline" size={24} color="#fff" />
        <Text style={styles.mainText} maxFontSizeMultiplier={1.3}>
          Record extra work
        </Text>
      </Pressable>
      {ew.loading && ew.entries.length === 0 ? <ActivityIndicator style={{ marginTop: 16 }} color={colors.blue600} /> : null}
      {ew.error && ew.entries.length === 0 ? (
        <Pressable onPress={() => void reload()} accessibilityRole="button" style={styles.errorBox}>
          <Text style={styles.errorText}>{userMessage(ew.error, "Couldn't load the extra work.")} Tap to try again.</Text>
        </Pressable>
      ) : null}
      {!ew.loading && !ew.error && ew.entries.length === 0 ? <Text style={styles.empty}>No extra work on this job yet.</Text> : null}
      {ew.entries.map((e) => {
        const mine = e.raised_by === currentUserId || (e.raised_by == null && !!e.queued);
        const unsent = mine && isUnsent(e);
        const status = EXTRA_WORK_CREW_STATUS[e.status as ExtraWorkStatus] ?? e.status;
        const red = e.status === "waiting_ok" || e.status === "ok_refused";
        return (
          <Pressable
            key={e.id}
            style={[styles.row, unsent && styles.rowUnsent]}
            onPress={() => (mine ? open(e.id) : undefined)}
            disabled={!mine}
            accessibilityRole={mine ? "button" : "text"}
            accessibilityLabel={`${e.note ?? "Extra work"}. ${status}${e.queued === "waiting" ? ". Waiting to send" : e.queued === "failed" ? ". Didn't send" : ""}`}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.note} numberOfLines={2}>
                {e.note?.trim() || "No note yet"}
              </Text>
              <Text style={[styles.status, red && styles.statusRed]}>{status}</Text>
              {e.status === "ok_refused" && e.ok_reply_note ? <Text style={styles.reply}>Office: {e.ok_reply_note}</Text> : null}
              {e.queued ? <Text style={styles.queued}>{e.queued === "failed" ? "Didn't send — see the sync badge" : "Waiting to send"}</Text> : null}
              {!mine ? <Text style={styles.by}>Recorded by someone else in the crew</Text> : null}
            </View>
            {mine ? <Ionicons name="chevron-forward" size={20} color={colors.slate400} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 12, gap: 10 },
  rule: { fontSize: 15, color: colors.slate700, lineHeight: 21 },
  main: {
    minHeight: MAIN_ACTION_HEIGHT,
    borderRadius: 12,
    backgroundColor: colors.blue600,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  mainText: { color: "#fff", fontSize: 17, fontWeight: "800" },
  empty: { fontSize: 15, color: colors.slate500, textAlign: "center", marginTop: 12 },
  errorBox: { padding: 12, borderRadius: 10, backgroundColor: colors.red100, minHeight: MIN_TOUCH },
  errorText: { color: colors.red600, fontSize: 14, fontWeight: "600" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    minHeight: MIN_TOUCH + 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  rowUnsent: { borderColor: colors.orange700, backgroundColor: colors.orange100 },
  note: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  status: { fontSize: 14, fontWeight: "600", color: colors.slate700, marginTop: 2 },
  statusRed: { color: colors.red600 },
  reply: { fontSize: 14, color: colors.slate700, marginTop: 2 },
  queued: { fontSize: 14, color: colors.yellow700, marginTop: 2 },
  by: { fontSize: 13, color: colors.slate500, marginTop: 2 },
});
