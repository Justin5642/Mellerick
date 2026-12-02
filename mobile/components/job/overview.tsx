import { useState } from "react";
import { View, Text, StyleSheet, TextInput, TouchableOpacity, Alert, Modal, FlatList } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../lib/supabase";
import { setSiteLocationHere } from "../../lib/siteLocation";
import { useJobEdit } from "../../lib/data/hooks/useJobEdit";
import { colors, MIN_TOUCH } from "../../lib/theme";
import { openExternalUrl, openNavigation } from "../../lib/open-external-url";
import { JobHoursScoreboard } from "./hours-scoreboard";
import { ScheduleNoteBanner } from "./schedule-note-banner";
import type { JobBooking } from "../../lib/data/reads/bookings";
import { dateRangeLabel } from "../../lib/scheduleDisplay";
import { scheduleDays } from "../../lib/scheduling";
import { SheetCancelButton } from "../ModalClose";
import { userMessage } from "../../lib/userMessage";
import { toast } from "../Toast";

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL;

const STATUS_OPTIONS = [
  { label: "Pending", value: "pending" },
  { label: "Scheduled", value: "scheduled" },
  { label: "In Progress", value: "in_progress" },
  { label: "Completed", value: "completed" },
  { label: "On Hold", value: "on_hold" },
  { label: "Cancelled", value: "cancelled" },
];

const PRIORITY_OPTIONS = [
  { label: "Low", value: "low" },
  { label: "Normal", value: "normal" },
  { label: "High", value: "high" },
  { label: "Urgent", value: "urgent" },
];

// Tap-to-open modal list instead of an always-visible inline wheel picker.
// The old @react-native-picker/picker <Picker> renders as a spinning wheel
// embedded directly in the page on iOS — swiping over it to scroll the
// screen also spins the wheel, silently changing the selected status/
// priority. Requiring an explicit tap to open a selection list means
// scrolling past this field can never change its value.
function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { label: string; value: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TouchableOpacity style={styles.selectField} onPress={() => setOpen(true)}>
        <Text style={styles.selectFieldText}>{current?.label ?? value}</Text>
        <Ionicons name="chevron-down" size={18} color={colors.slate400} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>{label}</Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.value}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.modalRow}
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.modalRowText, item.value === value && styles.modalRowTextActive]}>{item.label}</Text>
                  {item.value === value && <Ionicons name="checkmark" size={18} color={colors.blue600} />}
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

interface Job {
  id: string;
  status: string;
  priority: string;
  description: string | null;
  notes: string | null;
  job_type: string | null;
  created_at: string;
  scheduled_start: string | null;
  scheduled_end?: string | null;
  schedule_daily?: boolean | null;
  actual_start: string | null;
  actual_end: string | null;
  customers: { name: string; phone: string | null; mobile: string | null; email: string | null } | null;
  sites: {
    name: string;
    address_line1: string;
    suburb: string;
    state: string | null;
    postcode: string | null;
    site_lat: number | null;
    site_lng: number | null;
  } | null;
  overtime_reason?: string | null;
  overtime_category?: string | null;
}

// readOnly: view-only (not assigned — see JobNotesTab). Hides the edit card
// and the hours scoreboard, which records an overtime reason.
export function JobOverviewTab({
  job,
  currentUserId,
  readOnly = false,
  onChanged,
  bookings = null,
  isOffice = false,
}: {
  job: Job;
  currentUserId: string | null;
  readOnly?: boolean;
  /** The job's bookings — their current/upcoming scheduling notes head the tab (0109). */
  bookings?: JobBooking[] | null;
  isOffice?: boolean;
  /** Reload the job after something here changed it (the site pin). */
  onChanged?: () => void;
}) {
  const [status, setStatus] = useState(job.status);
  const [priority, setPriority] = useState(job.priority);
  const [description, setDescription] = useState(job.description ?? "");
  const [notes, setNotes] = useState(job.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [pinning, setPinning] = useState(false);
  const jobEdit = useJobEdit();

  // "Set site location here": pin the site where the tech is standing, so the
  // auto-clock fence is right (clock extras). Moving an existing pin asks first.
  function pinSiteHere() {
    const hasPin = job.sites?.site_lat != null && job.sites?.site_lng != null;
    const go = async () => {
      setPinning(true);
      try {
        await setSiteLocationHere(job.id);
        Alert.alert("Site location set", "Auto clock will use where you're standing for this site.");
        onChanged?.();
      } catch (e: any) {
        Alert.alert("Site location not set", e?.message ?? "Try again.");
      } finally {
        setPinning(false);
      }
    };
    if (!hasPin) return void go();
    Alert.alert("Move the site pin?", "Only do this if you're standing on the site and the current pin is wrong.", [
      { text: "Cancel", style: "cancel" },
      { text: "Move it here", onPress: () => void go() },
    ]);
  }

  async function save() {
    if (!jobEdit.ready) {
      Alert.alert("Not ready", "Please try again in a moment.");
      return;
    }
    setSaving(true);
    // THROUGH THE OUTBOX. This used to write straight to Supabase, so a
    // technician changing status/priority/description/notes with no signal lost
    // the edit outright — nothing queued it and nothing replayed it on
    // reconnect. The same screen already had a durable write path available
    // (useJobEdit), which is what makes the direct call a plain oversight
    // rather than a trade-off.
    try {
      await jobEdit.updateFields(job.id, { status, priority, description, notes });
    } catch (e) {
      setSaving(false);
      toast.error(userMessage(e));
      return;
    }
    setSaving(false);
    // Best-effort calendar resync. MUST carry the Bearer token — React Native has
    // no cookie jar, so an unauthenticated POST just 401s silently (Q1).
    //
    // The trailing .catch is deliberate rather than lazy, and it is the one place
    // in this file where a failure is NOT put in front of the user: offline is the
    // normal case for this app, the edit itself is already durable in the outbox,
    // and a "calendar didn't resync" warning on every save without signal would
    // teach the technician to dismiss warnings. The durable answer is to enqueue
    // "sync-calendar" through the outbox the way sign-off already does — that is a
    // change to the write path, not to this screen.
    if (API_BASE_URL) {
      supabase.auth.getSession()
        .then(({ data }) => {
          const token = data.session?.access_token;
          if (!token) return;
          fetch(`${API_BASE_URL}/api/jobs/${job.id}/sync-calendar`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        })
        .catch(() => {});
    }
    toast.success("Job updated.");
  }

  function openWaze() {
    // openNavigation owns the coordinates-then-address fallback this had, and
    // tells the technician when nothing on the device can open either link —
    // a bare Linking.openURL dropped that rejection, so a phone without Waze
    // was indistinguishable from a missed tap. It resolves to a boolean instead
    // of rejecting, so there is nothing left here to handle.
    void openNavigation(job.sites);
  }

  return (
    <View style={styles.container}>
      {/* Not on someone else's job: scheduling notes are the office's (16 Nov 2026). */}
      {!readOnly && <ScheduleNoteBanner bookings={bookings} userId={currentUserId} isOffice={isOffice} />}
      {!readOnly && <JobHoursScoreboard job={job} currentUserId={currentUserId} />}

      {!readOnly && <>
      <Text style={styles.sectionTitle}>Status & Priority</Text>
      <View style={styles.card}>
        <SelectField label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} />
        <SelectField label="Priority" value={priority} options={PRIORITY_OPTIONS} onChange={setPriority} />

        <Text style={styles.label}>Description</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={description}
          onChangeText={setDescription}
          multiline
          placeholder="Job description..."
        />

        <Text style={styles.label}>Internal Notes</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder="Notes for the technician..."
        />

        <TouchableOpacity accessibilityRole="button" style={styles.saveButton} onPress={save} disabled={saving}>
          <Text style={styles.saveButtonText}>{saving ? "Saving..." : "Save Changes"}</Text>
        </TouchableOpacity>
      </View>
      </>}

      <Text style={styles.sectionTitle}>Customer</Text>
      <View style={styles.card}>
        <Text style={styles.customerName}>{job.customers?.name ?? "—"}</Text>
        {job.customers?.phone && (
          <TouchableOpacity onPress={() => { void openExternalUrl(`tel:${job.customers?.phone}`, "the dialler"); }}>
            <Text style={styles.link}>📞 {job.customers.phone}</Text>
          </TouchableOpacity>
        )}
        {job.customers?.mobile && (
          <TouchableOpacity onPress={() => { void openExternalUrl(`tel:${job.customers?.mobile}`, "the dialler"); }}>
            <Text style={styles.link}>📱 {job.customers.mobile} (mobile)</Text>
          </TouchableOpacity>
        )}
        {job.customers?.email && (
          <TouchableOpacity onPress={() => { void openExternalUrl(`mailto:${job.customers?.email}`, "an email"); }}>
            <Text style={styles.link}>✉️ {job.customers.email}</Text>
          </TouchableOpacity>
        )}
      </View>

      {job.sites && (
        <>
          <Text style={styles.sectionTitle}>Site</Text>
          <View style={styles.card}>
            <Text style={styles.customerName}>{job.sites.name}</Text>
            <Text style={styles.meta}>{job.sites.address_line1}</Text>
            <Text style={styles.meta}>
              {job.sites.suburb} {job.sites.state} {job.sites.postcode}
            </Text>
            <TouchableOpacity onPress={openWaze}>
              <Text style={styles.link}>🧭 Navigate with Waze</Text>
            </TouchableOpacity>
            {/* Auto clock-in needs the site's coordinates; the office's hourly
                geocoder fills them from the address when it can (0082). */}
            {(job.sites.site_lat == null || job.sites.site_lng == null) && (
              <Text style={styles.noLocation}>
                No map location for this address, so auto clock-in won&apos;t work here. If you&apos;re on site, set it below.
              </Text>
            )}
            {!readOnly && (
              <TouchableOpacity accessibilityRole="button" onPress={pinSiteHere} disabled={pinning} style={styles.pinButton} accessibilityLabel="Set site location here">
                <Text style={styles.pinButtonText}>
                  {pinning ? "Getting your location…" : job.sites.site_lat == null ? "📍 Set site location here" : "📍 Pin wrong? Set it here"}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </>
      )}

      <Text style={styles.sectionTitle}>Timeline</Text>
      <View style={styles.card}>
        <View style={styles.timelineRow}>
          <Text style={styles.meta}>Created</Text>
          <Text style={styles.meta}>{new Date(job.created_at).toLocaleDateString("en-AU")}</Text>
        </View>
        {job.scheduled_start && (
          <View style={styles.timelineRow}>
            <Text style={styles.meta}>Scheduled</Text>
            <Text style={styles.meta}>
              {job.schedule_daily
                ? // Multi-day (0071): first to last booked day, not just the first.
                  (() => {
                    const days = scheduleDays({ scheduled_start: job.scheduled_start, scheduled_end: job.scheduled_end ?? null, schedule_daily: true });
                    return days.length > 0 ? dateRangeLabel(days[0].dateKey, days[days.length - 1].dateKey) : "";
                  })()
                : new Date(job.scheduled_start).toLocaleDateString("en-AU")}
            </Text>
          </View>
        )}
        {job.actual_start && (
          <View style={styles.timelineRow}>
            <Text style={styles.meta}>Started</Text>
            <Text style={styles.meta}>{new Date(job.actual_start).toLocaleDateString("en-AU")}</Text>
          </View>
        )}
        {job.actual_end && (
          <View style={styles.timelineRow}>
            <Text style={styles.meta}>Completed</Text>
            <Text style={styles.meta}>{new Date(job.actual_end).toLocaleDateString("en-AU")}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pinButton: { marginTop: 10, paddingVertical: 12, borderRadius: 8, alignItems: "center", backgroundColor: colors.slate100, minHeight: MIN_TOUCH, justifyContent: "center" },
  pinButtonText: { fontSize: 15, fontWeight: "700", color: colors.slate700 },
  container: { padding: 16 },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 8, marginTop: 12 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.border },
  label: { fontSize: 13, fontWeight: "600", color: colors.slate700, marginBottom: 6, marginTop: 10 },
  selectField: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.bg,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  selectFieldText: { fontSize: 14, color: colors.slate900, fontWeight: "500" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  modalSheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: 24, maxHeight: "60%" },
  modalTitle: { fontSize: 13, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", padding: 16, paddingBottom: 8 },
  modalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  modalRowText: { fontSize: 15, color: colors.slate900 },
  modalRowTextActive: { color: colors.blue600, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    backgroundColor: colors.bg,
    color: colors.slate900,
  },
  textArea: { minHeight: 70, textAlignVertical: "top" },
  saveButton: { backgroundColor: colors.blue600, borderRadius: 10, paddingVertical: 12, alignItems: "center", marginTop: 16, minHeight: MIN_TOUCH, justifyContent: "center" },
  saveButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },
  customerName: { fontSize: 15, fontWeight: "600", color: colors.slate900, marginBottom: 6 },
  link: { color: colors.blue600, fontSize: 13, marginTop: 4 },
  noLocation: { marginTop: 8, fontSize: 12, color: colors.orange700, backgroundColor: colors.orange100, padding: 8, borderRadius: 8 },
  meta: { fontSize: 13, color: colors.slate500 },
  timelineRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
});
