import { useEffect, useRef, useState, type ReactNode } from "react";
import { View, Text, ScrollView, StyleSheet, TextInput, TouchableOpacity, Alert, Platform, Modal } from "react-native";
import { Stack, useRouter, useLocalSearchParams } from "expo-router";
import DateTimePicker, { type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../lib/theme";
import { useJobEdit } from "../../lib/data/hooks/useJobEdit";
import { useWriteOutcome } from "../../lib/data/hooks/useWriteOutcome";
import { CustomerPicker } from "../../components/finance/customer-picker";
import { getCustomer, type Site, type CustomerListRow } from "../../lib/data/reads/customers";
import { listAssignableStaff, type AssignableStaff } from "../../lib/data/reads/schedule";
import { SiteFormSheet, type SiteSaveStatus } from "../../components/customer/site-form";
import { CustomerFormSheet } from "../../components/customer/customer-form";
import { SitePickerSheet } from "../../components/job/site-picker";
import { PICK_COST_CENTRE, type CompanyCostCentreOption } from "../../lib/bookingCostCentre";
import { loadCompanyCostCentres } from "../../lib/bookingCostCentreOptions";
import { userMessage, QUEUED_MESSAGE } from "../../lib/userMessage";
import { toast } from "../../components/Toast";

const JOB_TYPES = ["service", "installation", "maintenance", "emergency", "quote"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

export default function NewJobScreen() {
  const router = useRouter();
  const { customerId } = useLocalSearchParams<{ customerId?: string }>();
  const { createJob, ready } = useJobEdit();
  const writeOutcome = useWriteOutcome();
  const [title, setTitle] = useState("");
  const [customer, setCustomer] = useState<CustomerListRow | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [sites, setSites] = useState<Site[]>([]);
  const [site, setSite] = useState<Site | null>(null);
  const [pickSite, setPickSite] = useState(false);
  const [staff, setStaff] = useState<AssignableStaff[]>([]);
  // One or more technicians, in the order picked: the first is the job's
  // primary (assigned_to), the rest join the crew (JobsRepository.createJob).
  const [assignees, setAssignees] = useState<AssignableStaff[]>([]);
  const [pickAssignee, setPickAssignee] = useState(false);
  const [jobType, setJobType] = useState<(typeof JOB_TYPES)[number]>("service");
  const [priority, setPriority] = useState<(typeof PRIORITIES)[number]>("normal");
  const [schedDate, setSchedDate] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [description, setDescription] = useState("");
  // A scheduled job's bookings need a cost centre (19 Nov 2026). A COMPANY
  // cost centre: the job has no PO lines yet — once the job syncs, the server
  // adds the line (and the job's `<n>-1` PO when it has none) and tags the
  // bookings (JobsRepository.createJob → booking-cost-centre).
  const [costCentres, setCostCentres] = useState<CompanyCostCentreOption[]>([]);
  const [costCentresOnline, setCostCentresOnline] = useState(true);
  const [costCentre, setCostCentre] = useState<CompanyCostCentreOption | null>(null);
  const [pickCostCentre, setPickCostCentre] = useState(false);
  const [saving, setSaving] = useState(false);
  // "+ New customer" and "+ Add new site" open sheets over this screen, so
  // everything already entered here stays as it is.
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [addingSite, setAddingSite] = useState(false);
  // Sites added from this screen → where their save stands (SiteSaveStatus).
  const [siteStatus, setSiteStatus] = useState<Record<string, SiteSaveStatus>>({});
  // The customer whose sites are on screen; a slower load for a previous
  // pick must not replace them.
  const currentCustomerId = useRef<string | null>(null);
  // Sites added here, by customer: a queued site is not in the mirror or on the
  // server yet, so a reload of the list must keep it.
  const addedSites = useRef(new Map<string, Site[]>());

  async function loadSites(id: string) {
    currentCustomerId.current = id;
    // A customer just created on this phone may not be readable yet: no sites.
    const detail = await getCustomer(id).catch(() => null);
    if (currentCustomerId.current !== id) return;
    // Archived sites stay on old jobs but aren't offered for new ones.
    const loaded = (detail?.sites ?? []).filter((s) => s.is_active);
    const added = (addedSites.current.get(id) ?? []).filter((a) => !loaded.some((l) => l.id === a.id));
    setSites([...loaded, ...added]);
  }

  async function onSelectCustomer(c: CustomerListRow) {
    setCustomer(c);
    setPickCustomer(false);
    setSite(null);
    setSites([]);
    await loadSites(c.id);
  }

  // Pre-select the customer when launched from a customer's "New Job" shortcut.
  useEffect(() => {
    if (!customerId) return;
    let cancelled = false;
    getCustomer(customerId).then((detail) => {
      if (cancelled || !detail) return;
      currentCustomerId.current = detail.id;
      setCustomer({ id: detail.id, name: detail.name } as CustomerListRow);
      setSites((detail.sites ?? []).filter((s) => s.is_active));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [customerId]);

  function onCustomerCreated(id: string, name: string) {
    setCreatingCustomer(false);
    currentCustomerId.current = id;
    setCustomer({ id, name } as CustomerListRow);
    setSite(null);
    setSites([]);
  }

  function onSiteAdded(created: Site | undefined, status: SiteSaveStatus | undefined) {
    setAddingSite(false);
    if (!created || !customer) return;
    addedSites.current.set(customer.id, [...(addedSites.current.get(customer.id) ?? []), created]);
    setSites((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
    setSiteStatus((prev) => ({ ...prev, [created.id]: status ?? "pending" }));
    setSite(created);
  }

  function pickExistingSite(existing: Site) {
    setAddingSite(false);
    setSite(existing);
  }

  function openCostCentres() {
    void loadCompanyCostCentres().then((r) => {
      setCostCentres(r.list);
      setCostCentresOnline(r.online);
    });
    setPickCostCentre(true);
  }

  function openAssignee() {
    if (staff.length === 0) listAssignableStaff().then(setStaff).catch(() => {});
    setPickAssignee(true);
  }

  // iOS's inline "datetime" mode returns a full date+time in one control, same
  // as the original date-only picker did for date alone -- stays open for
  // continuous scrolling, same as before. Android has no combined mode, so the
  // date dialog chains into a second time dialog on selection.
  function onDateChange(event: DateTimePickerEvent, selected?: Date) {
    if (Platform.OS === "ios") {
      if (event.type === "set" && selected) setSchedDate(selected);
      return;
    }
    setShowDate(false);
    if (event.type !== "set" || !selected) return;
    const combined = new Date(selected);
    if (schedDate) combined.setHours(schedDate.getHours(), schedDate.getMinutes(), 0, 0);
    else combined.setHours(8, 0, 0, 0);
    setSchedDate(combined);
    setShowTime(true);
  }

  function onTimeChange(event: DateTimePickerEvent, selected?: Date) {
    setShowTime(false);
    if (event.type !== "set" || !selected || !schedDate) return;
    const combined = new Date(schedDate);
    combined.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
    setSchedDate(combined);
  }

  async function save() {
    if (saving || !ready) return;
    if (!customer) { Alert.alert("Customer required", "Select a customer for this job."); return; }
    if (!title.trim()) { Alert.alert("Title required", "Enter a job title."); return; }
    if (schedDate && !costCentre) { Alert.alert(PICK_COST_CENTRE, "Pick the cost centre the scheduled work is for."); return; }
    setSaving(true);
    try {
      const scheduledStartIso = schedDate ? schedDate.toISOString() : null;
      const { id, synced } = await createJob({
        customerId: customer.id,
        title: title.trim(),
        siteId: site?.id ?? null,
        crewIds: assignees.map((a) => a.id),
        jobType,
        priority,
        status: scheduledStartIso ? "scheduled" : "pending",
        scheduledStartIso,
        description: description.trim() || null,
        bookingCostCentreId: schedDate ? costCentre?.id ?? null : null,
      });
      const outcome = synced ? await writeOutcome(id) : "pending";
      if (!synced) {
        toast.success(QUEUED_MESSAGE);
        router.back();
      } else if (outcome === "failed") {
        // Online but the server rejected the insert — don't navigate to a job
        // detail that would 404; it's queued and will retry.
        Alert.alert("Couldn't create the job", "The server rejected it — it's queued and will retry. Check the sync status for details.");
        router.back();
      } else if (outcome === "pending") {
        // Online, but still waiting on a new site or customer from this
        // screen that the server hasn't accepted yet: the job follows it.
        toast.success(`${QUEUED_MESSAGE} The job goes right after the new site or customer it uses.`);
        router.back();
      } else {
        router.replace(`/job/${id}`);
      }
    } catch (e) {
      toast.error(`Couldn't create job: ${userMessage(e, "Please try again.")}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "New Job" }} />

      <Text style={styles.label}>Title</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="e.g. Annual backflow test" placeholderTextColor={colors.slate400} />

      <Text style={styles.label}>Customer</Text>
      <TouchableOpacity style={styles.selector} onPress={() => setPickCustomer(true)}>
        <Text style={[styles.selectorText, !customer && styles.placeholder]}>{customer ? customer.name : "Select customer…"}</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.slate400} />
      </TouchableOpacity>
      <TouchableOpacity onPress={() => setCreatingCustomer(true)} style={styles.inlineAction} accessibilityRole="button">
        <Ionicons name="add" size={16} color={colors.blue600} />
        <Text style={styles.inlineActionText}>New customer</Text>
      </TouchableOpacity>

      {customer && (
        <>
          <Text style={styles.label}>Site (optional)</Text>
          <TouchableOpacity style={styles.selector} onPress={() => setPickSite(true)}>
            <Text style={[styles.selectorText, !site && styles.placeholder]}>
              {site ? `${site.name}${site.suburb ? ` · ${site.suburb}` : ""}` : sites.length ? "Select site…" : "No sites yet — tap to add one"}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.slate400} />
          </TouchableOpacity>
          {site && siteStatus[site.id] === "settled" ? (
            <Text style={styles.siteOk}>New site saved.</Text>
          ) : site && siteStatus[site.id] === "pending" ? (
            <Text style={styles.siteNote}>New site saved on this phone — it syncs before the job.</Text>
          ) : site && siteStatus[site.id] === "failed" ? (
            <Text style={styles.siteWarn}>New site not accepted by the server yet — it keeps retrying. Check Sync status.</Text>
          ) : null}
        </>
      )}

      <Text style={styles.label}>Assign to (optional)</Text>
      <TouchableOpacity style={styles.selector} onPress={openAssignee}>
        <Text style={[styles.selectorText, assignees.length === 0 && styles.placeholder]}>
          {assignees.length ? assignees.map((a) => a.full_name).join(", ") : "Unassigned"}
        </Text>
        <Ionicons name="chevron-forward" size={16} color={colors.slate400} />
      </TouchableOpacity>

      <Text style={styles.label}>Type</Text>
      <View style={styles.chips}>
        {JOB_TYPES.map((t) => (
          <Chip key={t} label={t} active={jobType === t} onPress={() => setJobType(t)} />
        ))}
      </View>

      <Text style={styles.label}>Priority</Text>
      <View style={styles.chips}>
        {PRIORITIES.map((p) => (
          <Chip key={p} label={p} active={priority === p} onPress={() => setPriority(p)} />
        ))}
      </View>

      <Text style={styles.label}>Schedule (optional)</Text>
      <TouchableOpacity style={styles.selector} onPress={() => setShowDate(true)}>
        <Text style={[styles.selectorText, !schedDate && styles.placeholder]}>
          {schedDate
            ? `${schedDate.toLocaleDateString("en-AU")} · ${schedDate.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`
            : "Not scheduled"}
        </Text>
        <Ionicons name="calendar-outline" size={16} color={colors.slate400} />
      </TouchableOpacity>
      {showDate && (
        <DateTimePicker value={schedDate ?? new Date()} mode={Platform.OS === "ios" ? "datetime" : "date"} onChange={onDateChange} />
      )}
      {showTime && <DateTimePicker value={schedDate ?? new Date()} mode="time" onChange={onTimeChange} />}

      {schedDate && (
        <>
          <Text style={styles.label}>Cost centre</Text>
          <TouchableOpacity style={[styles.selector, !costCentre && styles.selectorProblem]} onPress={openCostCentres}>
            <Text style={[styles.selectorText, !costCentre && styles.placeholder]}>{costCentre ? costCentre.name : `${PICK_COST_CENTRE}…`}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.slate400} />
          </TouchableOpacity>
          <Text style={styles.siteNote}>What the scheduled work is costed to. Added to the job&apos;s PO when the job syncs.</Text>
        </>
      )}

      <Text style={[styles.label, { marginTop: 12 }]}>Description (optional)</Text>
      <TextInput style={[styles.input, styles.multiline]} value={description} onChangeText={setDescription} placeholder="What needs doing" placeholderTextColor={colors.slate400} multiline />

      <TouchableOpacity style={[styles.saveBtn, saving && styles.saveBtnDisabled]} onPress={save} disabled={saving}>
        <Text style={styles.saveText}>{saving ? "Saving…" : "Create job"}</Text>
      </TouchableOpacity>
      <Text style={styles.footnote}>The job number is assigned on sync.</Text>

      <CustomerPicker visible={pickCustomer} onClose={() => setPickCustomer(false)} onSelect={onSelectCustomer} />

      <SitePickerSheet
        visible={pickSite}
        sites={sites}
        selectedId={site?.id ?? null}
        onPick={(s) => { setSite(s); setPickSite(false); }}
        onAddNew={() => {
          setPickSite(false);
          // iOS won't present a modal while another is still sliding away;
          // wait out the picker's dismissal before opening the site sheet.
          setTimeout(() => setAddingSite(true), Platform.OS === "ios" ? 400 : 0);
        }}
        onClose={() => setPickSite(false)}
      />

      {customer && (
        <SiteFormSheet
          visible={addingSite}
          customerId={customer.id}
          existingSites={sites}
          onClose={() => setAddingSite(false)}
          onSaved={onSiteAdded}
          onUseExisting={pickExistingSite}
        />
      )}
      <CustomerFormSheet
        visible={creatingCustomer}
        onClose={() => setCreatingCustomer(false)}
        onSaved={(id, _synced, name) => onCustomerCreated(id, name)}
      />

      <PickerModal visible={pickCostCentre} title="Cost centre" onClose={() => setPickCostCentre(false)}>
        {costCentres.length === 0 && (
          <Text style={[styles.rowSub, { textTransform: "none", paddingVertical: 12 }]}>
            {costCentresOnline ? "Loading…" : "Picking a cost centre needs signal the first time. Leave the job unscheduled, or try again with signal."}
          </Text>
        )}
        {costCentres.map((c) => (
          <TouchableOpacity
            key={c.id}
            style={[styles.row, styles.checkRow]}
            onPress={() => { setCostCentre(c); setPickCostCentre(false); }}
            accessibilityState={{ selected: costCentre?.id === c.id }}
          >
            <Text style={[styles.rowText, { flex: 1 }]}>{c.name}</Text>
            {costCentre?.id === c.id && <Ionicons name="checkmark" size={20} color={colors.blue600} />}
          </TouchableOpacity>
        ))}
      </PickerModal>

      <PickerModal visible={pickAssignee} title="Assign to (one or more)" onClose={() => setPickAssignee(false)} closeLabel="Done">
        <TouchableOpacity style={styles.row} onPress={() => { setAssignees([]); setPickAssignee(false); }}>
          <Text style={styles.rowText}>Unassigned</Text>
        </TouchableOpacity>
        {staff.map((s) => {
          const picked = assignees.some((a) => a.id === s.id);
          return (
            <TouchableOpacity
              key={s.id}
              style={[styles.row, styles.checkRow]}
              onPress={() => setAssignees((prev) => (picked ? prev.filter((a) => a.id !== s.id) : [...prev, s]))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: picked }}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowText}>{s.full_name}</Text>
                <Text style={styles.rowSub}>{s.role}</Text>
              </View>
              <Ionicons name={picked ? "checkbox" : "square-outline"} size={22} color={picked ? colors.blue600 : colors.slate400} />
            </TouchableOpacity>
          );
        })}
      </PickerModal>
    </ScrollView>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

function PickerModal({ visible, title, onClose, closeLabel = "Cancel", children }: { visible: boolean; title: string; onClose: () => void; closeLabel?: string; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>{title}</Text>
          <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" style={{ maxHeight: 360 }}>{children}</ScrollView>
          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}><Text style={styles.cancelText}>{closeLabel}</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40 },
  label: { fontSize: 12, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 6, marginTop: 12 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, backgroundColor: colors.card, color: colors.slate900 },
  multiline: { minHeight: 64, textAlignVertical: "top" },
  selector: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: colors.card },
  selectorText: { fontSize: 14, color: colors.slate900, fontWeight: "500", flex: 1 },
  placeholder: { color: colors.slate400, fontWeight: "400" },
  selectorProblem: { borderColor: colors.red600 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  chipActive: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.slate700, textTransform: "capitalize" },
  chipTextActive: { color: "#fff" },
  saveBtn: { backgroundColor: colors.blue600, borderRadius: 10, paddingVertical: 14, alignItems: "center", marginTop: 22 },
  saveBtnDisabled: { opacity: 0.6 },
  saveText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  footnote: { fontSize: 11, color: colors.slate400, textAlign: "center", marginTop: 10 },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 28 },
  sheetTitle: { fontSize: 16, fontWeight: "800", color: colors.slate900, marginBottom: 8 },
  row: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border },
  rowText: { fontSize: 15, fontWeight: "600", color: colors.slate900 },
  rowSub: { fontSize: 12, color: colors.slate400, textTransform: "capitalize", marginTop: 1 },
  cancelBtn: { marginTop: 12, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.bg, alignItems: "center", borderWidth: 1, borderColor: colors.border },
  cancelText: { fontSize: 14, fontWeight: "600", color: colors.slate700 },
  inlineAction: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: 8 },
  inlineActionText: { fontSize: 13, fontWeight: "600", color: colors.blue600 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  siteOk: { fontSize: 12, color: colors.green600, marginTop: 6 },
  siteNote: { fontSize: 12, color: colors.slate500, marginTop: 6 },
  siteWarn: { fontSize: 12, color: colors.orange700, marginTop: 6 },
});
