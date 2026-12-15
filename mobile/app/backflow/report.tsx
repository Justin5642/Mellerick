import { useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  FlatList,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, MIN_TOUCH } from "../../lib/theme";
import { DEVICE_TYPES, PROTECTION_TYPES, TEST_TYPES, WATER_AUTHORITIES } from "../../lib/backflow";
import {
  REPORT_LABELS,
  REPORT_REQUIRED,
  applyReportRead,
  emptyReportForm,
  fillInSentence,
  reportProblems,
  type ReportField,
  type ReportForm,
} from "../../lib/backflowReport";
import { readReportPhoto } from "../../lib/backflowReportRead";
import { pickPhoto } from "../../lib/pickPhoto";
import { prepareImageForUpload } from "../../lib/imageUpload";
import { persistOutboxAttachment } from "../../lib/data/attachments";
import { useDataLayer } from "../../lib/data/DataProvider";
import { useFlush } from "../../lib/data/hooks/useFlush";
import { cryptoIdGen } from "../../lib/data/ids";
import { SheetCancelButton } from "../../components/ModalClose";
import { userMessage } from "../../lib/userMessage";
import { toast } from "../../components/Toast";

// Log a backflow test from a photo of the signed report — the phone's copy of
// the website's Log test report (14 Dec 2026). The photo is the legal record,
// so it comes first. With signal the reader fills the boxes (the website's
// reader, lib/backflowReportRead.ts); without it the tester types them. Save
// goes through the outbox (BackflowReportsRepository → POST
// /api/backflow/reports, idempotent on testId), so a save in a dead zone is
// kept on the phone with its photo and sends when there is signal. The rules
// are the web's (lib/backflowReport.ts), so the server accepts what is queued.

type Option = { value: string; label: string };
const RESULTS: Option[] = [
  { value: "pass", label: "Pass" },
  { value: "fail", label: "Fail" },
];
const SELECTS: Partial<Record<ReportField, Option[]>> = {
  water_authority: WATER_AUTHORITIES,
  device_type: DEVICE_TYPES,
  protection_type: PROTECTION_TYPES,
  test_type: TEST_TYPES,
  result: RESULTS,
};
const YES_NO: ReportField[] = [
  "check_valve_1_leaked",
  "check_valve_2_leaked",
  "relief_valve_opened",
  "upstream_isolation_valve_tight",
  "downstream_isolation_valve_tight",
  "strainer_cleaned",
  "isolating_valves_padlocked",
  "complies_with_as_nzs_3500_1",
];
const NUMBER_FIELDS: ReportField[] = ["postcode", "size_mm", "mains_pressure_kpa", "check_valve_1_kpa", "check_valve_2_kpa", "relief_valve_kpa"];
const DATE_FIELDS: ReportField[] = ["test_date", "test_kit_calibration_date"];

const SECTIONS: { title: string; fields: ReportField[] }[] = [
  {
    title: "2. Property",
    fields: ["address_line1", "suburb", "postcode", "water_authority", "water_meter_number", "water_authority_property_number", "fire_service_meter_number"],
  },
  { title: "3. Device", fields: ["device_type", "protection_type", "make", "model", "serial_number", "size_mm", "location_description"] },
  {
    title: "4. Test",
    fields: [
      "test_type",
      "test_date",
      "result",
      "reason_for_failure",
      "mains_pressure_kpa",
      "check_valve_1_kpa",
      "check_valve_1_leaked",
      "check_valve_2_kpa",
      "check_valve_2_leaked",
      "relief_valve_kpa",
      "relief_valve_opened",
      "upstream_isolation_valve_tight",
      "downstream_isolation_valve_tight",
      "strainer_cleaned",
      "isolating_valves_padlocked",
      "complies_with_as_nzs_3500_1",
      "test_kit_serial_number",
      "test_kit_calibration_date",
    ],
  },
  { title: "5. Tester", fields: ["tester_name", "tester_licence_number", "tester_phone"] },
  { title: "6. Contact for next year", fields: ["contact_name", "contact_phone", "contact_email", "remarks"] },
];

export default function BackflowReportScreen() {
  const router = useRouter();
  const { device } = useLocalSearchParams<{ device?: string }>();
  const layer = useDataLayer();
  const flush = useFlush();
  const testId = useRef(cryptoIdGen.newId()).current;
  const [photo, setPhoto] = useState<string | null>(null);
  const [form, setForm] = useState<ReportForm>(emptyReportForm);
  const [unsure, setUnsure] = useState<Set<ReportField>>(new Set());
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;

  function setField(k: ReportField, v: string) {
    setForm((f) => ({ ...f, [k]: v }));
    setUnsure((u) => {
      if (!u.has(k)) return u;
      const n = new Set(u);
      n.delete(k);
      return n;
    });
  }

  async function read(uri: string) {
    setReading(true);
    setReadError(null);
    try {
      const result = await readReportPhoto(uri);
      if (!result.is_report) {
        setReadError("That doesn't look like a backflow test report. Check the photo, or fill the details in by hand.");
        return;
      }
      const applied = applyReportRead(formRef.current, result);
      setForm((prev) => applyReportRead(prev, result).form);
      setUnsure(new Set(applied.unsure));
      if (applied.filled.length === 0) toast.info("Nothing could be read off the report — fill the details in by hand.");
      else if (applied.unsure.length) toast.success(`Filled ${applied.filled.length} boxes. Check the ${applied.unsure.length} in amber.`);
      else toast.success(`Filled ${applied.filled.length} boxes from the report. Check them before saving.`);
    } catch (e) {
      setReadError(userMessage(e, "The photo couldn't be read just now. Fill the details in by hand."));
    } finally {
      setReading(false);
    }
  }

  async function takePhoto(source: "camera" | "library") {
    const picked = await pickPhoto(source);
    if (!picked) return;
    const uri = await prepareImageForUpload(picked);
    setPhoto(uri);
    void read(uri);
  }

  async function save() {
    if (!photo) {
      Alert.alert("Photo needed", "Take a photo of the signed test report first — it's the legal record.");
      return;
    }
    const problems = reportProblems(form);
    if (problems.length) {
      Alert.alert("Not finished", fillInSentence(problems));
      return;
    }
    if (!layer) {
      toast.error("The app is still starting — try again in a moment.");
      return;
    }
    setSaving(true);
    try {
      const staged = await persistOutboxAttachment(photo, "jpg");
      await layer.backflowReports.queueSave({ testId, photoLocalPath: staged, form, deviceId: device ?? null });
      const online = await flush();
      toast.success(online ? "Test report saved." : "Saved on this phone — it sends when you have signal.");
      router.back();
    } catch (e) {
      toast.error(userMessage(e, "The test couldn't be saved. Try again."));
    } finally {
      setSaving(false);
    }
  }

  const unsureCount = unsure.size;

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.cardTitle}>1. Photo of the signed report</Text>
          <Text style={styles.hint}>Required — it&apos;s the legal record. With signal, the details fill in from it.</Text>
          <View style={styles.row}>
            <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={() => void takePhoto("camera")} disabled={reading || saving}>
              <Ionicons name="camera" size={18} color="#fff" />
              <Text style={styles.buttonText}>{photo ? "Retake" : "Take photo"}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.button, styles.buttonOutline]} onPress={() => void takePhoto("library")} disabled={reading || saving}>
              <Ionicons name="images" size={18} color={colors.blue600} />
              <Text style={[styles.buttonText, { color: colors.blue600 }]}>Choose photo</Text>
            </TouchableOpacity>
          </View>
          {photo && <Image source={{ uri: photo }} style={styles.preview} contentFit="contain" accessibilityLabel="The test report photo" />}
          {reading && (
            <View style={styles.row}>
              <ActivityIndicator />
              <Text style={styles.hint}>Reading the report… this can take a minute.</Text>
            </View>
          )}
          {readError && (
            <View>
              <Text style={styles.warn}>{readError}</Text>
              {photo && (
                <TouchableOpacity accessibilityRole="button" onPress={() => void read(photo)} style={{ minHeight: MIN_TOUCH, justifyContent: "center" }}>
                  <Text style={styles.link}>Read photo again</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          {unsureCount > 0 && (
            <Text style={styles.warn}>
              {unsureCount} {unsureCount === 1 ? "box" : "boxes"} the reader wasn&apos;t sure of — check {unsureCount === 1 ? "it" : "them"} against the photo.
            </Text>
          )}
        </View>

        {SECTIONS.map((s) => (
          <View key={s.title} style={styles.card}>
            <Text style={styles.cardTitle}>{s.title}</Text>
            {s.fields
              .filter((k) => k !== "reason_for_failure" || form.result === "fail")
              .map((k) => (
                <Field key={k} field={k} value={form[k]} unsure={unsure.has(k)} onChange={(v) => setField(k, v)} />
              ))}
          </View>
        ))}

        <TouchableOpacity accessibilityRole="button" style={[styles.button, styles.save]} onPress={() => void save()} disabled={saving || reading}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Save test report</Text>}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ field, value, unsure, onChange }: { field: ReportField; value: string; unsure: boolean; onChange: (v: string) => void }) {
  const required = REPORT_REQUIRED.includes(field) || field === "reason_for_failure";
  const label = `${REPORT_LABELS[field]}${required ? " *" : ""}`;
  const options = SELECTS[field];
  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, unsure && { color: "#92400e" }]}>
        {label}
        {unsure ? "  — check" : ""}
      </Text>
      {options ? (
        <Picker label={REPORT_LABELS[field]} value={value} options={options} unsure={unsure} onChange={onChange} />
      ) : YES_NO.includes(field) ? (
        <View style={styles.row}>
          {[
            { v: "yes", t: "Yes" },
            { v: "no", t: "No" },
            { v: "", t: "—" },
          ].map((o) => (
            <TouchableOpacity
              key={o.t}
              accessibilityRole="button"
              accessibilityState={{ selected: value === o.v }}
              style={[styles.chip, value === o.v && styles.chipOn, unsure && styles.unsure]}
              onPress={() => onChange(o.v)}
            >
              <Text style={[styles.chipText, value === o.v && styles.chipTextOn]}>{o.t}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : (
        <TextInput
          style={[styles.input, unsure && styles.unsure, field === "remarks" && { minHeight: 70, textAlignVertical: "top" }]}
          value={value}
          onChangeText={onChange}
          placeholder={DATE_FIELDS.includes(field) ? "YYYY-MM-DD" : undefined}
          keyboardType={NUMBER_FIELDS.includes(field) ? "numeric" : field === "contact_email" ? "email-address" : field.endsWith("phone") ? "phone-pad" : "default"}
          autoCapitalize={field === "contact_email" ? "none" : "sentences"}
          multiline={field === "remarks"}
        />
      )}
    </View>
  );
}

function Picker({ label, value, options, unsure, onChange }: { label: string; value: string; options: Option[]; unsure: boolean; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <TouchableOpacity accessibilityRole="button" style={[styles.select, unsure && styles.unsure]} onPress={() => setOpen(true)}>
        <Text style={[styles.selectText, !current && { color: colors.slate400 }]} numberOfLines={1}>
          {current ? current.label : "Select…"}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.slate400} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{label}</Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.value}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.sheetRow}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.selectText, value === item.value && { color: colors.blue600, fontWeight: "700" }]}>{item.label}</Text>
                  {value === item.value && <Ionicons name="checkmark" size={18} color={colors.blue600} />}
                </TouchableOpacity>
              )}
            />
            <SheetCancelButton onPress={() => setOpen(false)} />
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 14, marginHorizontal: 16, marginTop: 14 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.slate700, marginBottom: 8 },
  hint: { fontSize: 13, color: colors.slate500, marginBottom: 8 },
  warn: { fontSize: 14, color: "#92400e", marginTop: 8 },
  link: { fontSize: 14, fontWeight: "700", color: colors.blue600 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: MIN_TOUCH,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.blue600,
  },
  buttonOutline: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.blue600 },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  save: { marginHorizontal: 16, marginTop: 18, minHeight: 56 },
  preview: { width: "100%", height: 260, marginTop: 12, borderRadius: 8, backgroundColor: colors.slate100 },
  fieldGroup: { marginBottom: 12 },
  fieldLabel: { fontSize: 13, fontWeight: "600", color: colors.slate700, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH,
    fontSize: 16,
    backgroundColor: colors.bg,
    color: colors.slate900,
  },
  unsure: { borderColor: "#f59e0b", backgroundColor: "#fffbeb" },
  select: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.bg,
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH,
  },
  selectText: { fontSize: 15, color: colors.slate900, flexShrink: 1, marginRight: 6 },
  chip: { minHeight: MIN_TOUCH, minWidth: 64, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  chipText: { fontSize: 15, color: colors.slate700 },
  chipTextOn: { color: "#fff", fontWeight: "700" },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: 24, maxHeight: "60%" },
  sheetTitle: { fontSize: 13, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", padding: 16, paddingBottom: 8 },
  sheetRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, minHeight: MIN_TOUCH },
});
