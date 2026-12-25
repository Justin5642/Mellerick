import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { colors, MAIN_ACTION_HEIGHT, MIN_TOUCH } from "../../../lib/theme";
import { useAuth } from "../../../lib/auth-context";
import { useExtraWork } from "../../../lib/data/hooks/useExtraWork";
import { listExtraWorkMaterialOptions, type MaterialOption } from "../../../lib/data/reads/extraWork";
import {
  EXTRA_WORK_CREW_RULE,
  EXTRA_WORK_CREW_STATUS,
  EXTRA_WORK_DO_NOT_START,
  EXTRA_WORK_STEPS,
  EXTRA_WORK_STEP_TITLES,
  mustNotStart,
  noteProblem,
  stillOpenProblem,
  type ExtraWorkStatus,
  type ExtraWorkStep,
} from "../../../lib/extraWork";
import { canFinish, canStart, isSentToOffice, parseQuantity, resumeStep } from "../../../lib/extraWorkFlow";
import { prepareImageForUpload } from "../../../lib/imageUpload";
import { joinSegments, useDictation } from "../../../lib/dictation";
import { netInfoConnectivity } from "../../../lib/data/net/connectivity";
import { QUEUED_MESSAGE, userMessage } from "../../../lib/userMessage";
import { toast } from "../../../components/Toast";

// Extra work, one step per screen (0144, draft — Justin's spec): before photo →
// what needs doing (typed or spoken, "Get the OK first") → do the work (Start /
// Finish take the time out of the job clock) → after photo → materials (the
// short list, or a photo of the docket) → Send (or "Send as still open").
// Every step is saved through the outbox the moment it is done, so nothing is
// lost with no signal, and an unsent entry can be picked up again from the
// job's Extra work list. The crew never pick what to call it: no "variation",
// no "warranty", no money. The way out is the native header's Back.

export default function ExtraWorkFlowScreen() {
  const { id: jobId, entry: entryParam } = useLocalSearchParams<{ id: string; entry?: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const ew = useExtraWork(jobId);
  const [entryId, setEntryId] = useState<string | null>(typeof entryParam === "string" ? entryParam : null);
  const [step, setStep] = useState<ExtraWorkStep | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    navigation.setOptions({ title: "Extra work" });
  }, [navigation]);

  useEffect(() => {
    if (!entryId && ew.ready) setEntryId(ew.newEntryId());
  }, [entryId, ew]);

  const entry = useMemo(() => (entryId ? ew.entries.find((e) => e.id === entryId) ?? null : null), [ew.entries, entryId]);
  const photos = useMemo(() => ew.photos.filter((p) => p.extraWorkId === entryId), [ew.photos, entryId]);
  const materials = useMemo(() => ew.materials.filter((m) => m.entry_id === entryId), [ew.materials, entryId]);

  // Open on the right step once: a new entry at the before photo, an unsent one where it was left.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || ew.loading) return;
    if (entryParam && !entry && !ew.error) return; // still arriving
    placed.current = true;
    setStep(resumeStep(entry, photos.map((p) => p.photoType)));
  }, [ew.loading, ew.error, entry, entryParam, photos]);

  // Waiting for the office's OK: look again every 30 s (the mirror syncs it back).
  const reload = ew.reload;
  useEffect(() => {
    if (entry?.status !== "waiting_ok") return;
    const t = setInterval(() => void reload(), 30_000);
    return () => clearInterval(t);
  }, [entry?.status, reload]);

  const run = useCallback(async (fn: () => Promise<{ synced: boolean } | void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await fn();
      if (r && !r.synced) toast.info(QUEUED_MESSAGE);
      return true;
    } catch (e) {
      toast.error(userMessage(e, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  /** Record the entry the first time anything is saved. */
  const ensureCreated = useCallback(
    async (extra?: { status?: "draft" | "waiting_ok"; note?: string | null }) => {
      if (entry || !entryId || !userId) return;
      await ew.create({ id: entryId, raisedBy: userId, ...extra });
    },
    [entry, entryId, userId, ew]
  );

  if (!userId || !entryId || step === null) {
    return (
      <SafeAreaView style={styles.center} edges={["bottom", "left", "right"]}>
        <ActivityIndicator color={colors.blue600} />
      </SafeAreaView>
    );
  }

  const index = EXTRA_WORK_STEPS.indexOf(step);
  const go = (s: ExtraWorkStep) => setStep(s);
  const next = () => go(EXTRA_WORK_STEPS[Math.min(index + 1, EXTRA_WORK_STEPS.length - 1)]);
  const back = () => go(EXTRA_WORK_STEPS[Math.max(index - 1, 0)]);
  const sent = !!entry && isSentToOffice(entry.status);

  async function takePhoto(kind: "before" | "after", from: "camera" | "library") {
    const perm = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      toast.error(from === "camera" ? "Camera access is off. Turn it on in Settings." : "Photo access is off. Turn it on in Settings.");
      return;
    }
    const result = from === "camera" ? await ImagePicker.launchCameraAsync({ quality: 1 }) : await ImagePicker.launchImageLibraryAsync({ quality: 1 });
    if (result.canceled || !result.assets?.length) return;
    const uri = result.assets[0].uri;
    // Queued the moment the camera returns (copied into the outbox's own folder),
    // so there is no unsaved gap to lose it in.
    await run(async () => {
      const sourceUri = await prepareImageForUpload(uri);
      await ensureCreated();
      return ew.addPhoto({ entryId: entryId!, uploadedBy: userId!, photoType: kind, sourceUri });
    }, "The photo didn't save. Try again.");
  }

  return (
    <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
      <View style={styles.progress} accessibilityRole="header">
        <Text style={styles.stepCount}>
          Step {index + 1} of {EXTRA_WORK_STEPS.length}
        </Text>
        <Text style={styles.stepTitle} maxFontSizeMultiplier={1.3}>
          {EXTRA_WORK_STEP_TITLES[step]}
        </Text>
        {entry ? (
          <Text style={[styles.statusLine, mustNotStart(entry) && styles.red]}>
            {EXTRA_WORK_CREW_STATUS[entry.status as ExtraWorkStatus] ?? entry.status}
            {entry.queued === "waiting" ? " · waiting to send" : entry.queued === "failed" ? " · didn't send" : ""}
          </Text>
        ) : null}
      </View>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {step === "before" || step === "after" ? (
          <PhotoStep
            kind={step}
            rule={step === "before" ? EXTRA_WORK_CREW_RULE : null}
            photos={photos.filter((p) => p.photoType === step)}
            disabled={busy || sent}
            onTake={(from) => void takePhoto(step, from)}
          />
        ) : null}
        {step === "note" ? (
          <NoteStep
            initialNote={entry?.note ?? ""}
            initialOkFirst={entry?.status === "waiting_ok"}
            locked={!!entry && entry.status !== "draft"}
            busy={busy}
            onSave={async (note, okFirst) => {
              const status = okFirst ? ("waiting_ok" as const) : ("draft" as const);
              const ok = await run(async () => {
                if (!entry) return ew.create({ id: entryId, raisedBy: userId, status, note });
                return ew.update(entryId, entry.status === "draft" ? { note, status } : { note });
              }, "The note didn't save. Try again.");
              if (ok) next();
            }}
          />
        ) : null}
        {step === "work" ? (
          <WorkStep
            entry={entry}
            busy={busy}
            onStart={() =>
              void run(async () => {
                await ensureCreated();
                return ew.start({ entryId, staffId: userId });
              }, "Couldn't start the clock. Try again.")
            }
            onFinish={() => void run(() => ew.finish({ entryId, staffId: userId }), "Couldn't stop the clock. Try again.")}
            onCheck={() => void ew.reload()}
            onSendOpen={() => go("send")}
          />
        ) : null}
        {step === "materials" ? (
          <MaterialsStep
            materials={materials}
            disabled={busy || sent}
            onAdd={(m) =>
              void run(async () => {
                await ensureCreated();
                return ew.addMaterial({ entryId, ...m });
              }, "That didn't save. Try again.")
            }
            onRemove={(mid) => void run(() => ew.removeMaterial(mid), "Couldn't remove it. Try again.")}
            onDocket={async () => {
              const perm = await ImagePicker.requestCameraPermissionsAsync();
              if (!perm.granted) {
                toast.error("Camera access is off. Turn it on in Settings.");
                return;
              }
              const result = await ImagePicker.launchCameraAsync({ quality: 1 });
              if (result.canceled || !result.assets?.length) return;
              const uri = result.assets[0].uri;
              await run(async () => {
                const sourceUri = await prepareImageForUpload(uri);
                await ensureCreated();
                return ew.addDocket({ entryId, sourceUri });
              }, "The docket photo didn't save. Try again.");
            }}
          />
        ) : null}
        {step === "send" ? (
          <SendStep
            entry={entry}
            busy={busy}
            onSend={async (stillOpenReason) => {
              if (!entry || noteProblem(entry.note)) {
                toast.error("Add a note first — say what needs doing.");
                go("note");
                return;
              }
              const ok = await run(async () => {
                return ew.update(entryId, stillOpenReason ? { status: "still_open", open_reason: stillOpenReason } : { status: "sent" });
              }, "It didn't send. Try again.");
              if (ok) {
                toast.success(stillOpenReason ? "Sent to the office as still open." : "Sent to the office.");
                router.back();
              }
            }}
            onDelete={() =>
              Alert.alert("Throw this away?", "The extra work you recorded here will be deleted.", [
                { text: "Keep it", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () =>
                    void run(() => ew.remove(entryId), "Couldn't delete it. Try again.").then((ok) => {
                      if (ok) router.back();
                    }),
                },
              ])
            }
          />
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          style={[styles.navBtn, index === 0 && styles.off]}
          disabled={index === 0}
          onPress={back}
          accessibilityRole="button"
          accessibilityLabel="Previous step"
        >
          <Ionicons name="chevron-back" size={18} color={colors.slate700} />
          <Text style={styles.navText}>Back</Text>
        </Pressable>
        {step !== "send" && step !== "note" ? (
          <Pressable style={[styles.navBtn, styles.navMain]} onPress={next} accessibilityRole="button" accessibilityLabel="Next step">
            <Text style={[styles.navText, styles.navMainText]}>Next</Text>
            <Ionicons name="chevron-forward" size={18} color="#fff" />
          </Pressable>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function PhotoStep({
  kind,
  rule,
  photos,
  disabled,
  onTake,
}: {
  kind: "before" | "after";
  rule: string | null;
  photos: { id: string; localUri: string | null; queued: string | null }[];
  disabled: boolean;
  onTake: (from: "camera" | "library") => void;
}) {
  return (
    <View style={styles.gap}>
      {rule ? <Text style={styles.rule}>{rule}</Text> : null}
      <Text style={styles.hint}>{kind === "before" ? "Take a photo of it before you start." : "Take a photo of it now it's done."}</Text>
      <Pressable
        style={[styles.big, disabled && styles.off]}
        disabled={disabled}
        onPress={() => onTake("camera")}
        accessibilityRole="button"
        accessibilityLabel={kind === "before" ? "Take the before photo" : "Take the after photo"}
      >
        <Ionicons name="camera-outline" size={26} color="#fff" />
        <Text style={styles.bigText}>{photos.length > 0 ? "Take another photo" : "Take photo"}</Text>
      </Pressable>
      <Pressable style={[styles.plain, disabled && styles.off]} disabled={disabled} onPress={() => onTake("library")} accessibilityRole="button" accessibilityLabel="Choose a photo from the gallery">
        <Text style={styles.plainText}>Choose from gallery</Text>
      </Pressable>
      {photos.length > 0 ? (
        <View style={styles.thumbRow}>
          {photos.map((p) => (
            <View key={p.id} style={styles.thumbWrap}>
              {p.localUri ? <Image source={{ uri: p.localUri }} style={styles.thumb} /> : <Ionicons name="image-outline" size={32} color={colors.green600} />}
              <Text style={styles.small}>{p.queued === "failed" ? "Didn't send" : p.queued ? "Waiting to send" : "Saved"}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.small}>No photo yet — tap Next to carry on without one.</Text>
      )}
    </View>
  );
}

function NoteStep({
  initialNote,
  initialOkFirst,
  locked,
  busy,
  onSave,
}: {
  initialNote: string;
  initialOkFirst: boolean;
  locked: boolean;
  busy: boolean;
  onSave: (note: string, okFirst: boolean) => Promise<void>;
}) {
  const [note, setNote] = useState(initialNote);
  const [okFirst, setOkFirst] = useState(initialOkFirst);
  const [problem, setProblem] = useState<string | null>(null);
  const dictation = useDictation(({ text }) => {
    if (text) setNote((prev) => joinSegments(prev, text));
    else toast.info("Didn't catch that. Try again, or type it.");
  });
  return (
    <View style={styles.gap}>
      <TextInput
        style={styles.input}
        value={dictation.listening ? joinSegments(note, dictation.text) : note}
        onChangeText={(t) => {
          setNote(t);
          setProblem(null);
        }}
        placeholder="What needs doing? e.g. Broken pipe under the slab"
        multiline
        maxLength={2000}
        accessibilityLabel="What needs doing"
      />
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
      {dictation.available ? (
        <Pressable
          style={[styles.plain, dictation.listening && styles.listening]}
          onPress={async () => (dictation.listening ? dictation.stop() : void (await dictation.start({ online: await netInfoConnectivity.isOnline() })))}
          accessibilityRole="button"
          accessibilityLabel={dictation.listening ? "Stop the voice note" : "Speak the note"}
        >
          <Ionicons name={dictation.listening ? "stop-circle-outline" : "mic-outline"} size={20} color={colors.blue600} />
          <Text style={styles.plainText}>{dictation.listening ? "Stop" : "Speak instead"}</Text>
        </Pressable>
      ) : null}
      {dictation.error ? <Text style={styles.problem}>{dictation.error}</Text> : null}
      <Pressable
        style={[styles.check, okFirst && styles.checkOn, locked && styles.off]}
        disabled={locked}
        onPress={() => setOkFirst((v) => !v)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: okFirst, disabled: locked }}
        accessibilityLabel="Get the OK first"
      >
        <Ionicons name={okFirst ? "checkbox" : "square-outline"} size={24} color={okFirst ? colors.blue600 : colors.slate500} />
        <View style={{ flex: 1 }}>
          <Text style={styles.checkTitle}>Get the OK first</Text>
          <Text style={styles.small}>The office is told straight away. Don&apos;t start until they reply.</Text>
        </View>
      </Pressable>
      <Pressable
        style={[styles.big, busy && styles.off]}
        disabled={busy}
        onPress={() => {
          const p = noteProblem(note);
          if (p) {
            setProblem(p);
            return;
          }
          void onSave(note.trim(), okFirst);
        }}
        accessibilityRole="button"
        accessibilityLabel={okFirst ? "Save and ask the office" : "Save the note"}
      >
        <Text style={styles.bigText}>{okFirst && !locked ? "Save and ask the office" : "Save and carry on"}</Text>
      </Pressable>
    </View>
  );
}

function WorkStep({
  entry,
  busy,
  onStart,
  onFinish,
  onCheck,
  onSendOpen,
}: {
  entry: { status: string; note: string | null; started_at: string | null; finished_at: string | null; ok_reply_note: string | null } | null;
  busy: boolean;
  onStart: () => void;
  onFinish: () => void;
  onCheck: () => void;
  onSendOpen: () => void;
}) {
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", timeZone: "Australia/Melbourne" });
  if (entry && entry.status === "waiting_ok") {
    return (
      <View style={styles.gap}>
        <View style={styles.stop} accessibilityRole="alert">
          <Ionicons name="hand-left-outline" size={28} color={colors.red600} />
          <Text style={styles.stopText}>{EXTRA_WORK_DO_NOT_START}</Text>
        </View>
        <Pressable style={styles.plain} onPress={onCheck} accessibilityRole="button" accessibilityLabel="Check for the office's reply">
          <Ionicons name="refresh" size={18} color={colors.blue600} />
          <Text style={styles.plainText}>Check for a reply</Text>
        </Pressable>
      </View>
    );
  }
  if (entry && entry.status === "ok_refused") {
    return (
      <View style={styles.gap}>
        <View style={styles.stop} accessibilityRole="alert">
          <Ionicons name="close-circle-outline" size={28} color={colors.red600} />
          <Text style={styles.stopText}>{EXTRA_WORK_CREW_STATUS.ok_refused}</Text>
          {entry.ok_reply_note ? <Text style={styles.stopNote}>Office: {entry.ok_reply_note}</Text> : null}
        </View>
        <Pressable style={styles.plain} onPress={onSendOpen} accessibilityRole="button" accessibilityLabel="Close it off and send it to the office">
          <Text style={styles.plainText}>Close it off — send it to the office</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.gap}>
      {entry?.status === "ok_given" ? <Text style={styles.okText}>{EXTRA_WORK_CREW_STATUS.ok_given}</Text> : null}
      <Text style={styles.hint}>Press Start when you begin and Finish when it&apos;s done — the time comes off the job&apos;s clock while you do it.</Text>
      {canStart(entry) || !entry ? (
        <Pressable style={[styles.big, styles.green, busy && styles.off]} disabled={busy} onPress={onStart} accessibilityRole="button" accessibilityLabel="Start the extra work">
          <Ionicons name="play-circle-outline" size={26} color="#fff" />
          <Text style={styles.bigText}>Start</Text>
        </Pressable>
      ) : null}
      {canFinish(entry) && entry?.started_at ? (
        <>
          <Text style={styles.small}>Started at {time(entry.started_at)}</Text>
          <Pressable style={[styles.big, styles.redBtn, busy && styles.off]} disabled={busy} onPress={onFinish} accessibilityRole="button" accessibilityLabel="Finish the extra work">
            <Ionicons name="stop-circle-outline" size={26} color="#fff" />
            <Text style={styles.bigText}>Finish</Text>
          </Pressable>
        </>
      ) : null}
      {entry?.started_at && entry.finished_at ? (
        <Text style={styles.okText}>
          Done — {time(entry.started_at)} to {time(entry.finished_at)}
        </Text>
      ) : null}
    </View>
  );
}

function MaterialsStep({
  materials,
  disabled,
  onAdd,
  onRemove,
  onDocket,
}: {
  materials: { id: string; name: string; quantity: number | null; unit: string | null; docket: boolean; queued: string | null }[];
  disabled: boolean;
  onAdd: (m: { optionId: string | null; name: string; quantity: number; unit: string | null }) => void;
  onRemove: (id: string) => void;
  onDocket: () => void;
}) {
  const [options, setOptions] = useState<MaterialOption[] | null>(null);
  const [picked, setPicked] = useState<MaterialOption | null>(null);
  const [otherName, setOtherName] = useState("");
  const [qty, setQty] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listExtraWorkMaterialOptions()
      .then((o) => live && setOptions(o))
      .catch(() => live && setOptions([]));
    return () => {
      live = false;
    };
  }, []);
  const isOther = picked?.name.toLowerCase() === "other";
  function add() {
    if (!picked) return;
    const q = parseQuantity(qty);
    if (q === null) {
      setProblem("How many? Enter a number.");
      return;
    }
    const name = isOther ? otherName.trim() : picked.name;
    if (!name) {
      setProblem("Say what it was.");
      return;
    }
    onAdd({ optionId: picked.id, name, quantity: q, unit: picked.unit });
    setPicked(null);
    setQty("");
    setOtherName("");
    setProblem(null);
  }
  return (
    <View style={styles.gap}>
      <Text style={styles.hint}>What did you use? Pick from the list, or take a photo of the docket. Nothing used? Tap Next.</Text>
      {materials.map((m) => (
        <View key={m.id} style={styles.matRow}>
          <Text style={styles.matText}>
            {m.docket ? `Docket photo (${m.queued === "failed" ? "didn't send" : m.queued ? "waiting to send" : "sent"})` : `${m.name} — ${m.quantity ?? ""} ${m.unit ?? ""}`}
            {!m.docket && m.queued ? " · waiting to send" : ""}
          </Text>
          {!m.docket && !disabled ? (
            <Pressable style={styles.iconBtn} onPress={() => onRemove(m.id)} accessibilityRole="button" accessibilityLabel={`Remove ${m.name}`}>
              <Ionicons name="trash-outline" size={20} color={colors.red600} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {options === null ? <ActivityIndicator color={colors.blue600} /> : null}
      <View style={styles.chips}>
        {(options ?? []).map((o) => (
          <Pressable
            key={o.id}
            style={[styles.chip, picked?.id === o.id && styles.chipOn, disabled && styles.off]}
            disabled={disabled}
            onPress={() => setPicked(o)}
            accessibilityRole="radio"
            accessibilityState={{ selected: picked?.id === o.id }}
            accessibilityLabel={o.name}
          >
            <Text style={[styles.chipText, picked?.id === o.id && styles.chipTextOn]}>{o.name}</Text>
          </Pressable>
        ))}
      </View>
      {picked ? (
        <View style={styles.gap}>
          {isOther ? <TextInput style={styles.field} value={otherName} onChangeText={setOtherName} placeholder="What was it?" maxLength={200} accessibilityLabel="What was it" /> : null}
          <View style={styles.qtyRow}>
            <TextInput
              style={[styles.field, { flex: 1 }]}
              value={qty}
              onChangeText={(t) => {
                setQty(t);
                setProblem(null);
              }}
              keyboardType="decimal-pad"
              placeholder="How many"
              accessibilityLabel={`How many ${picked.unit}`}
            />
            <Text style={styles.unit}>{picked.unit}</Text>
            <Pressable style={[styles.addBtn, disabled && styles.off]} disabled={disabled} onPress={add} accessibilityRole="button" accessibilityLabel="Add material">
              <Text style={styles.bigText}>Add</Text>
            </Pressable>
          </View>
          {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        </View>
      ) : null}
      <Pressable style={[styles.plain, disabled && styles.off]} disabled={disabled} onPress={onDocket} accessibilityRole="button" accessibilityLabel="Take a photo of the docket">
        <Ionicons name="receipt-outline" size={20} color={colors.blue600} />
        <Text style={styles.plainText}>Photo of the docket</Text>
      </Pressable>
    </View>
  );
}

function SendStep({
  entry,
  busy,
  onSend,
  onDelete,
}: {
  entry: { status: string; note: string | null; started_at: string | null; finished_at: string | null } | null;
  busy: boolean;
  onSend: (stillOpenReason: string | null) => Promise<void>;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  if (entry && isSentToOffice(entry.status)) {
    return <Text style={styles.okText}>{EXTRA_WORK_CREW_STATUS[entry.status as ExtraWorkStatus]}. The office sorts out the rest.</Text>;
  }
  if (entry?.status === "waiting_ok") {
    return <Text style={styles.stopText}>{EXTRA_WORK_DO_NOT_START}</Text>;
  }
  const running = canFinish(entry);
  const refused = entry?.status === "ok_refused";
  return (
    <View style={styles.gap}>
      <Text style={styles.hint}>Sends it to the office. You can&apos;t change it after that.</Text>
      {running ? <Text style={styles.problem}>Press Finish on the Do the work step first, so the time stops.</Text> : null}
      {!refused ? (
        <Pressable
          style={[styles.big, (busy || running) && styles.off]}
          disabled={busy || running}
          onPress={() => void onSend(null)}
          accessibilityRole="button"
          accessibilityLabel="Send to the office"
        >
          <Ionicons name="send" size={22} color="#fff" />
          <Text style={styles.bigText}>Send</Text>
        </Pressable>
      ) : null}
      {!open ? (
        <Pressable style={styles.plain} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Send as still open">
          <Text style={styles.plainText}>Send as still open…</Text>
        </Pressable>
      ) : (
        <View style={styles.gap}>
          <TextInput
            style={styles.input}
            value={reason}
            onChangeText={(t) => {
              setReason(t);
              setProblem(null);
            }}
            placeholder="Why is it still open? e.g. waiting on a part"
            multiline
            maxLength={500}
            accessibilityLabel="Why it's still open"
          />
          {problem ? <Text style={styles.problem}>{problem}</Text> : null}
          <Pressable
            style={[styles.big, (busy || running) && styles.off]}
            disabled={busy || running}
            onPress={() => {
              const p = stillOpenProblem(reason);
              if (p) {
                setProblem(p);
                return;
              }
              void onSend(reason.trim());
            }}
            accessibilityRole="button"
            accessibilityLabel="Send as still open"
          >
            <Text style={styles.bigText}>Send as still open</Text>
          </Pressable>
        </View>
      )}
      {entry?.status === "draft" ? (
        <Pressable style={styles.plain} onPress={onDelete} accessibilityRole="button" accessibilityLabel="Delete this extra work">
          <Ionicons name="trash-outline" size={18} color={colors.red600} />
          <Text style={[styles.plainText, styles.red]}>Delete it instead</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg },
  progress: { padding: 16, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.card },
  stepCount: { fontSize: 14, fontWeight: "600", color: colors.slate500 },
  stepTitle: { fontSize: 22, fontWeight: "800", color: colors.slate900, marginTop: 2 },
  statusLine: { fontSize: 14, fontWeight: "600", color: colors.slate700, marginTop: 4 },
  red: { color: colors.red600 },
  body: { padding: 16, paddingBottom: 40 },
  gap: { gap: 12 },
  rule: { fontSize: 16, color: colors.slate900, lineHeight: 22, fontWeight: "600" },
  hint: { fontSize: 15, color: colors.slate700, lineHeight: 21 },
  small: { fontSize: 14, color: colors.slate500 },
  problem: { fontSize: 14, fontWeight: "700", color: colors.red600 },
  big: {
    minHeight: MAIN_ACTION_HEIGHT,
    borderRadius: 12,
    backgroundColor: colors.blue600,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  green: { backgroundColor: colors.green600 },
  redBtn: { backgroundColor: colors.red600 },
  bigText: { color: "#fff", fontSize: 17, fontWeight: "800" },
  plain: {
    minHeight: MIN_TOUCH,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
  },
  plainText: { fontSize: 15, fontWeight: "700", color: colors.blue600 },
  listening: { borderColor: colors.blue600, backgroundColor: colors.blue100 },
  off: { opacity: 0.45 },
  thumbRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  thumbWrap: { alignItems: "center", gap: 4 },
  thumb: { width: 96, height: 96, borderRadius: 8 },
  input: { minHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, fontSize: 16, color: colors.slate900, backgroundColor: "#fff", textAlignVertical: "top" },
  field: { minHeight: MIN_TOUCH, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, fontSize: 16, color: colors.slate900, backgroundColor: "#fff" },
  check: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, minHeight: MIN_TOUCH, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  checkOn: { borderColor: colors.blue600, backgroundColor: "#eff6ff" },
  checkTitle: { fontSize: 16, fontWeight: "700", color: colors.slate900 },
  stop: { padding: 16, borderRadius: 12, backgroundColor: colors.red100, alignItems: "center", gap: 6 },
  stopText: { fontSize: 18, fontWeight: "800", color: colors.red600, textAlign: "center" },
  stopNote: { fontSize: 15, color: colors.slate900, textAlign: "center" },
  okText: { fontSize: 16, fontWeight: "700", color: colors.green600 },
  matRow: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  matText: { flex: 1, fontSize: 15, color: colors.slate900 },
  iconBtn: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: MIN_TOUCH, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, justifyContent: "center" },
  chipOn: { borderColor: colors.blue600, backgroundColor: colors.blue100 },
  chipText: { fontSize: 15, fontWeight: "600", color: colors.slate700 },
  chipTextOn: { color: colors.blue600, fontWeight: "800" },
  qtyRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  unit: { fontSize: 15, color: colors.slate700, minWidth: 36 },
  addBtn: { minHeight: MIN_TOUCH, paddingHorizontal: 18, borderRadius: 10, backgroundColor: colors.blue600, justifyContent: "center" },
  footer: { flexDirection: "row", gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  navBtn: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  navMain: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  navText: { fontSize: 16, fontWeight: "700", color: colors.slate700 },
  navMainText: { color: "#fff" },
});
