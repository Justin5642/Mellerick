import { useMemo, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { HELP_TOPICS, searchHelp, type HelpTopic } from "../lib/fieldHelp";
import { askHelp } from "../lib/helpAsk";
import { userMessage } from "../lib/userMessage";
import { colors, MIN_TOUCH } from "../lib/theme";

// Help (Justin, 2 Dec 2026: "show the boys how to do anything they ask").
// Type what you need: the how-to topics filter as you type, on the phone, with
// no signal. "Ask" sends the question to the office server, which answers in
// the app's own words from the same guide (lib/fieldHelp.ts) — online only.

export default function HelpScreen() {
  const params = useLocalSearchParams<{ q?: string }>();
  const [query, setQuery] = useState(typeof params.q === "string" ? params.q : "");
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ question: string; text: string | null; error: string | null; topicIds: string[] } | null>(null);

  const matches = useMemo(() => searchHelp(query), [query]);
  const answerTopics = useMemo(
    () => (answer ? answer.topicIds.map((id) => HELP_TOPICS.find((t) => t.id === id)).filter((t): t is HelpTopic => !!t) : []),
    [answer]
  );

  async function ask() {
    const q = query.trim();
    if (q.length < 3 || asking) return;
    setAsking(true);
    try {
      const res = await askHelp(q);
      setAnswer({ question: q, text: res.answer, error: null, topicIds: res.topicIds });
    } catch (e) {
      setAnswer({
        question: q,
        text: null,
        error: userMessage(e, "Couldn't get an answer just now — have a look at the topics below, or ask the office."),
        topicIds: searchHelp(q, HELP_TOPICS, 5).map((t) => t.id),
      });
    } finally {
      setAsking(false);
    }
  }

  const listed = answer && answer.question === query.trim() ? answerTopics : matches;

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: "Help" }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.lead} maxFontSizeMultiplier={1.4}>
          What do you need to do?
        </Text>
        <View style={styles.searchRow}>
          <Ionicons name="search" size={20} color={colors.slate400} />
          <TextInput
            value={query}
            onChangeText={(t) => {
              setQuery(t);
              setOpen(null);
            }}
            placeholder="e.g. clock off, take a photo, builder sign"
            placeholderTextColor={colors.slate400}
            style={styles.input}
            returnKeyType="search"
            onSubmitEditing={ask}
            autoCorrect
            accessibilityLabel="Search help"
            maxLength={300}
          />
          {query ? (
            <Pressable onPress={() => { setQuery(""); setAnswer(null); }} hitSlop={10} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={20} color={colors.slate400} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          style={[styles.askBtn, (query.trim().length < 3 || asking) && styles.askBtnOff]}
          onPress={ask}
          disabled={query.trim().length < 3 || asking}
          accessibilityRole="button"
          accessibilityLabel="Ask this question"
        >
          {asking ? <ActivityIndicator color="#fff" /> : <Ionicons name="chatbubble-ellipses-outline" size={18} color="#fff" />}
          <Text style={styles.askText}>{asking ? "Asking…" : "Ask"}</Text>
        </Pressable>
        <Text style={styles.hint} maxFontSizeMultiplier={1.3}>
          The topics below work with no signal. "Ask" needs signal.
        </Text>

        {answer && answer.question === query.trim() ? (
          <View style={[styles.answer, answer.error ? styles.answerError : null]} accessibilityLiveRegion="polite">
            <Text style={styles.answerLabel}>{answer.error ? "No answer" : "Answer"}</Text>
            <Text style={styles.answerText} maxFontSizeMultiplier={1.5} selectable>
              {answer.text ?? answer.error}
            </Text>
          </View>
        ) : null}

        <Text style={styles.section}>
          {query.trim() ? (listed.length ? "Matching topics" : "No topics match — try other words, or tap Ask") : "All topics"}
        </Text>
        {listed.map((t) => (
          <HelpTopicCard key={t.id} topic={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} />
        ))}
        <Text style={styles.footer}>Still stuck? Ring the office.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function HelpTopicCard({ topic, open, onToggle }: { topic: HelpTopic; open: boolean; onToggle: () => void }) {
  return (
    <View style={styles.card}>
      <Pressable style={styles.cardHead} onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <Text style={styles.cardTitle} maxFontSizeMultiplier={1.4}>
          {topic.title}
        </Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.slate500} />
      </Pressable>
      {open ? (
        <View style={styles.steps}>
          {topic.steps.map((s, i) => (
            <View key={i} style={styles.step}>
              <Text style={styles.stepNo}>{i + 1}</Text>
              <Text style={styles.stepText} maxFontSizeMultiplier={1.5}>
                {s}
              </Text>
            </View>
          ))}
          {topic.tip ? (
            <Text style={styles.tip} maxFontSizeMultiplier={1.5}>
              Tip: {topic.tip}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40 },
  lead: { fontSize: 18, fontWeight: "700", color: colors.slate900, marginBottom: 10 },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 52,
  },
  input: { flex: 1, fontSize: 16, color: colors.slate900, paddingVertical: 10 },
  askBtn: {
    marginTop: 10,
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: colors.blue600,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  askBtnOff: { opacity: 0.5 },
  askText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  hint: { fontSize: 13, color: colors.slate500, marginTop: 6 },
  answer: { marginTop: 14, backgroundColor: colors.blue100, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.blue100 },
  answerError: { backgroundColor: colors.yellow100, borderColor: colors.yellow100 },
  answerLabel: { fontSize: 12, fontWeight: "700", color: colors.slate500, marginBottom: 6, textTransform: "uppercase" },
  answerText: { fontSize: 16, lineHeight: 23, color: colors.slate900 },
  section: { fontSize: 13, fontWeight: "700", color: colors.slate500, marginTop: 20, marginBottom: 8 },
  card: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 8 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, padding: 14, minHeight: MIN_TOUCH + 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: "600", color: colors.slate900 },
  steps: { paddingHorizontal: 14, paddingBottom: 14, gap: 10 },
  step: { flexDirection: "row", gap: 10 },
  stepNo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.blue600,
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
    lineHeight: 24,
    overflow: "hidden",
  },
  stepText: { flex: 1, fontSize: 15, lineHeight: 22, color: colors.slate700 },
  tip: { fontSize: 14, lineHeight: 20, color: colors.slate500, fontStyle: "italic" },
  footer: { fontSize: 13, color: colors.slate500, textAlign: "center", marginTop: 16 },
});
