import { listJobClockStages } from "../../lib/data/reads/clockStages";
import { cameraReportToday } from "../../lib/cameraReport";
import { CAMERA_REPORT_CLOCK_OFF_WARNING, cameraStagesAmong } from "../../lib/finishChecks";
import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Modal, Platform, ScrollView, Alert } from "react-native";
import DateTimePicker, { DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../lib/supabase";
import { colors, MAIN_ACTION_HEIGHT, MIN_TOUCH } from "../../lib/theme";
import { useTimeClock } from "../../lib/data/hooks/useTimeClock";
import { offerSitePinAfterClockOn } from "../../lib/sitePinOffer";
import { currentFix } from "../../lib/clockFix";
import { getJobCostCentres, type JobCostCentre } from "../../lib/data/reads/jobBilling";
import { ScreenError } from "../../design/components/ScreenError";
import { unwrapRows } from "../../lib/data/reads/unwrap";
import { closeProblem, hoursBetween } from "../../lib/data/repositories/timeEntries";
import { netInfoConnectivity } from "../../lib/data/net/connectivity";
import { useDataLayer } from "../../lib/data/DataProvider";
import { useSyncSettled } from "../../lib/data/hooks/useSyncSettled";
import { reconcileRows } from "../../lib/data/reconcile";
import { TIME_ENTRY_SELECT_WITH_STAFF, TIME_ENTRY_SELECT_WITH_STAFF_AND_VARIATION } from "../../lib/timeEntryColumns";
import { type BookingWindow } from "../../lib/bookings";
import { useClockOnTarget } from "./clock-on-stage-picker";
import { isMissingVariationColumn, isOpenVariation, planClockSwitch } from "../../lib/variationTime";
import type { ClockVariation } from "../../lib/data/reads/clockVariations";
import { useRole } from "../../design/guards/useRole";
import { useExtraWorkEnabled } from "../../lib/data/hooks/useExtraWork";
import { clockPlace } from "../../lib/clockLocation";
import { RATE_CHOICES, canEditEntry, rateOverrideFor, type RateChoice } from "../../lib/timeEntryOffice";
import { SheetCancelButton } from "../ModalClose";
import { userMessage } from "../../lib/userMessage";
import { toast } from "../Toast";

interface TimeEntry {
  id: string;
  staff_id: string;
  clock_in: string;
  clock_out: string | null;
  hours: number | null;
  auto_clocked: boolean;
  entry_type?: "work" | "travel";
  cost_center_id: string | null;
  edited_at?: string | null;
  profiles: { full_name: string } | null;
  // Where the phone was at clock-on/off (0092) — shown to office/admin only.
  clock_in_lat?: number | null;
  clock_in_lng?: number | null;
  clock_in_accuracy?: number | null;
  clock_out_lat?: number | null;
  clock_out_lng?: number | null;
  clock_out_accuracy?: number | null;
  /** Time against a variation (0120, draft); absent on a database without it. */
  variation_id?: string | null;
}

interface EditingEntry {
  mode: "edit" | "add";
  entryId?: string;
  entryType: "work" | "travel";
  clockIn: Date;
  clockOut: Date | null;
  costCenterId: string | null;
  /** Whose hours these are. Office/admin can pick anyone; everyone else, themselves. */
  staffId: string;
  /** Admin only — see lib/timeEntryOffice.ts. */
  rate: RateChoice;
}

interface StaffOption {
  id: string;
  full_name: string;
}

interface SitePin {
  lat: number | null;
  lng: number | null;
  fenceM: number | null;
}

// The shared shape from the read layer — the Billing tab allocates expenses to
// the same stages, so both screens use one definition and one query.
type CostCenterOption = JobCostCentre;

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" });
}
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
}
function formatDateTime(d: Date) {
  return d.toLocaleString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// A provisional row shown the instant a clock-in is queued, so the entry is
// visible immediately (including fully offline). It carries the same
// client-generated id as the queued write, so when the outbox syncs and the
// server list reloads, the real row replaces this one with no duplicate.
function optimisticEntry(
  id: string,
  staffId: string,
  clockInIso: string,
  costCenterId: string | null = null,
  variationId: string | null = null
): TimeEntry {
  return {
    variation_id: variationId,
    id,
    staff_id: staffId,
    clock_in: clockInIso,
    clock_out: null,
    hours: null,
    auto_clocked: false,
    entry_type: "work",
    cost_center_id: costCenterId,
    edited_at: null,
    profiles: { full_name: "You" },
  };
}

// Tap-to-open bottom-sheet list, same pattern as overview.tsx's SelectField —
// avoids the inline @react-native-picker/picker wheel, which on iOS also
// spins (and silently changes the value) when the user is just scrolling
// the page past it.
function CostCenterPicker({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string | null;
  options: CostCenterOption[];
  disabled?: boolean;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value);
  const listData: (CostCenterOption | { id: "none"; name: "Unassigned"; code: null })[] = [
    { id: "none", name: "Unassigned", code: null },
    ...options,
  ];

  return (
    <>
      <TouchableOpacity
        style={[styles.stageField, disabled && styles.stageFieldDisabled]}
        onPress={() => !disabled && setOpen(true)}
      >
        <Text style={styles.stageFieldText} numberOfLines={1}>
          {current ? `${current.name}${current.po_number ? ` (PO #${current.po_number})` : ""}` : "Assign to stage..."}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.slate400} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Assign to Stage</Text>
            <FlatList
              data={listData}
              keyExtractor={(o) => o.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.modalRow}
                  onPress={() => {
                    onChange(item.id === "none" ? null : item.id);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.modalRowText, (value ?? "none") === item.id && styles.modalRowTextActive]}>
                    {item.name}
                    {"po_number" in item && item.po_number ? ` (PO #${item.po_number})` : ""}
                  </Text>
                  {(value ?? "none") === item.id && <Ionicons name="checkmark" size={18} color={colors.blue600} />}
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

/** The server has time_entries.variation_id (0120, draft) — learnt from the last online read this session. */
let variationColumnSeen = false;

// Move an entry onto a variation, or back to the stage (0120, draft). Same
// tap-to-open sheet as the stage picker. Names and statuses only — no price.
function VariationPicker({
  value,
  variations,
  disabled,
  onChange,
}: {
  value: string | null;
  variations: ClockVariation[];
  disabled?: boolean;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = variations.find((v) => v.id === value);
  const options: { id: string; name: string }[] = [
    { id: "none", name: "Stage work (not a variation)" },
    ...variations.filter((v) => isOpenVariation(v) || v.id === value).map((v) => ({ id: v.id, name: `Variation: ${v.name}` })),
  ];
  return (
    <>
      <TouchableOpacity
        style={[styles.stageField, value ? styles.variationField : null, disabled && styles.stageFieldDisabled]}
        onPress={() => !disabled && setOpen(true)}
        accessibilityLabel="Variation"
      >
        <Text style={styles.stageFieldText} numberOfLines={1}>
          {value ? `Variation: ${current?.name ?? "Variation"} — not in the stage's hours` : "Stage work · move onto a variation…"}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.slate400} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Stage work or a variation?</Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.modalRow}
                  onPress={() => {
                    onChange(item.id === "none" ? null : item.id);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.modalRowText, (value ?? "none") === item.id && styles.modalRowTextActive]}>{item.name}</Text>
                  {(value ?? "none") === item.id && <Ionicons name="checkmark" size={18} color={colors.blue600} />}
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

// Tapping the field toggles an inline picker on iOS (spinner, combined
// date+time in one control) or opens the native date dialog on Android,
// which then chains into a native time dialog — Android's DateTimePicker
// has no combined "datetime" mode, only "date" and "time" separately.
function DateTimeField({ label, value, onChange }: { label: string; value: Date; onChange: (d: Date) => void }) {
  const [showDate, setShowDate] = useState(false);
  const [showTime, setShowTime] = useState(false);

  function openPicker() {
    if (Platform.OS === "ios") {
      setShowDate((s) => !s);
    } else {
      setShowDate(true);
    }
  }

  function onDateChange(event: DateTimePickerEvent, selected?: Date) {
    if (Platform.OS === "android") {
      setShowDate(false);
      if (event.type === "dismissed" || !selected) return;
      const merged = new Date(value);
      merged.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate());
      onChange(merged);
      setShowTime(true);
      return;
    }
    if (selected) onChange(selected);
  }

  function onTimeChange(event: DateTimePickerEvent, selected?: Date) {
    setShowTime(false);
    if (event.type === "dismissed" || !selected) return;
    const merged = new Date(value);
    merged.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
    onChange(merged);
  }

  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TouchableOpacity style={styles.stageField} onPress={openPicker}>
        <Text style={styles.stageFieldText}>{formatDateTime(value)}</Text>
        <Ionicons name="calendar-outline" size={14} color={colors.slate400} />
      </TouchableOpacity>
      {showDate && (
        <DateTimePicker
          value={value}
          mode={Platform.OS === "ios" ? "datetime" : "date"}
          display={Platform.OS === "ios" ? "spinner" : "default"}
          onChange={onDateChange}
        />
      )}
      {showTime && Platform.OS === "android" && (
        <DateTimePicker value={value} mode="time" display="default" onChange={onTimeChange} />
      )}
    </View>
  );
}

// Office/admin: whose hours these are (web "Staff member" picker). Same
// bottom-sheet pattern as the stage picker.
function StaffPicker({
  value,
  options,
  currentUserId,
  onChange,
}: {
  value: string;
  options: StaffOption[];
  currentUserId: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value);
  return (
    <>
      <TouchableOpacity style={styles.stageField} onPress={() => setOpen(true)}>
        <Text style={styles.stageFieldText} numberOfLines={1}>
          {current ? `${current.full_name}${current.id === currentUserId ? " (you)" : ""}` : value === currentUserId ? "You" : "Choose who did the work"}
        </Text>
        <Ionicons name="chevron-down" size={14} color={colors.slate400} />
      </TouchableOpacity>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setOpen(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Who did the work?</Text>
            <FlatList
              data={options}
              keyExtractor={(o) => o.id}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.modalRow}
                  onPress={() => {
                    onChange(item.id);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.modalRowText, value === item.id && styles.modalRowTextActive]}>
                    {item.full_name}
                    {item.id === currentUserId ? " (you)" : ""}
                  </Text>
                  {value === item.id && <Ionicons name="checkmark" size={18} color={colors.blue600} />}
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

function TimeEntryModal({
  visible,
  editing,
  costCenters,
  staff,
  currentUserId,
  isAdmin,
  onChange,
  onCancel,
  onSave,
  onDelete,
}: {
  visible: boolean;
  editing: EditingEntry | null;
  costCenters: CostCenterOption[];
  /** Office/admin only: the people hours can be logged for. Empty = no picker. */
  staff: StaffOption[];
  currentUserId: string;
  /** Shows the billing-band picker (rate_override is admin-only — 0025). */
  isAdmin: boolean;
  onChange: (next: EditingEntry) => void;
  onCancel: () => void;
  onSave: () => void;
  onDelete?: () => void;
}) {
  if (!editing) return null;
  const hoursPreview =
    editing.clockOut && editing.clockOut.getTime() > editing.clockIn.getTime()
      ? Math.round(((editing.clockOut.getTime() - editing.clockIn.getTime()) / 3600000) * 100) / 100
      : null;
  const problem = editing.clockOut ? closeProblem(editing.clockIn.toISOString(), editing.clockOut.toISOString()) : null;
  const invalid = problem !== null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={onCancel}>
        <TouchableOpacity activeOpacity={1} style={styles.editSheet} onPress={() => {}}>
          <Text style={styles.modalTitle}>{editing.mode === "add" ? "Add Manual Entry" : "Edit Time Entry"}</Text>
          {/* Scrolls once the office fields (staff, type, billing rate) make it taller than the screen. */}
          <ScrollView style={styles.editScroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.editHint}>
            Use this when auto clock-in/out didn&apos;t work — set the real start/end time yourself.
          </Text>

          {staff.length > 0 && (
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Staff member</Text>
              <StaffPicker
                value={editing.staffId}
                options={staff}
                currentUserId={currentUserId}
                onChange={(id) => onChange({ ...editing, staffId: id })}
              />
            </View>
          )}

          {editing.mode === "add" && staff.length > 0 && (
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Type</Text>
              <View style={styles.chipRow}>
                {(["work", "travel"] as const).map((t) => (
                  <TouchableOpacity accessibilityRole="button"
                    key={t}
                    style={[styles.chip, editing.entryType === t && styles.chipActive]}
                    onPress={() => onChange({ ...editing, entryType: t })}
                  >
                    <Text style={[styles.chipText, editing.entryType === t && styles.chipTextActive]}>{t === "work" ? "Work" : "Travel"}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          <DateTimeField label="Start" value={editing.clockIn} onChange={(d) => onChange({ ...editing, clockIn: d })} />

          {editing.clockOut ? (
            <>
              <DateTimeField label="End" value={editing.clockOut} onChange={(d) => onChange({ ...editing, clockOut: d })} />
              <TouchableOpacity onPress={() => onChange({ ...editing, clockOut: null })}>
                <Text style={styles.linkText}>Mark as still clocked in</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity onPress={() => onChange({ ...editing, clockOut: new Date() })}>
              <Text style={styles.linkText}>+ Set end time</Text>
            </TouchableOpacity>
          )}

          {problem === "before_start" && <Text style={styles.errorText}>End time must be after start time</Text>}
          {problem === "over_24h" && <Text style={styles.errorText}>One entry can&apos;t be longer than 24 hours — split it into a day each</Text>}
          {hoursPreview != null && !invalid && <Text style={styles.hoursPreview}>{hoursPreview.toFixed(2)}h</Text>}

          {editing.entryType !== "travel" && costCenters.length > 0 && (
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Stage</Text>
              <CostCenterPicker
                value={editing.costCenterId}
                options={costCenters}
                onChange={(v) => onChange({ ...editing, costCenterId: v })}
              />
            </View>
          )}

          {editing.entryType !== "travel" && isAdmin && (
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Billing rate</Text>
              <View style={styles.chipRow}>
                {RATE_CHOICES.filter((c) => !c.editOnly || editing.mode === "edit").map((c) => (
                  <TouchableOpacity accessibilityRole="button"
                    key={c.value}
                    style={[styles.chip, editing.rate === c.value && styles.chipActive]}
                    onPress={() => onChange({ ...editing, rate: c.value })}
                  >
                    <Text style={[styles.chipText, editing.rate === c.value && styles.chipTextActive]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.editHintSmall}>
                Overrides the automatic weekday/weekend detection — e.g. Normal for a weekend job booked for convenience.
                {editing.mode === "edit" ? " The current setting can't be shown here; “Leave as it is” keeps it." : ""}
              </Text>
            </View>
          )}

          </ScrollView>

          <View style={styles.editActions}>
            {onDelete && (
              <TouchableOpacity accessibilityRole="button" style={styles.deleteButton} onPress={onDelete}>
                <Text style={styles.deleteButtonText}>Delete</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity accessibilityRole="button" style={styles.cancelButton} onPress={onCancel}>
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.saveButton, invalid && styles.saveButtonDisabled]} onPress={onSave} disabled={invalid}>
              <Text style={styles.saveButtonText}>Save</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

export function JobTimeTab({
  jobId,
  currentUserId,
  scheduledCostCenterId,
  myBookings,
  editEntryId,
}: {
  jobId: string;
  currentUserId: string;
  // Open this entry's edit sheet once the list has it (the 7 am "You didn't
  // sign out" push). Only when the viewer may edit it; asked once per id.
  editEntryId?: string | null;
  // The stage picked when this job was scheduled — manual clock-in defaults to
  // it instead of landing unassigned.
  scheduledCostCenterId?: string | null;
  // This technician's own bookings on the job (0079; null/absent before then). A clock-in defaults to the cost centre of
  // the booking covering now, then the nearest one today, then the job's.
  myBookings?: (BookingWindow & { variation_id?: string | null })[] | null;
}) {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [costCentersFailed, setCostCentersFailed] = useState(false);
  const timeClock = useTimeClock();
  const role = useRole();
  const isOffice = role === "office" || role === "admin";
  // Extra work (0144, draft) replaces variations for technicians: no variation
  // clock-on, switch or per-entry picker for them once it is switched on.
  const extraWorkOn = useExtraWorkEnabled() === true;
  const hideVariations = extraWorkOn && !isOffice;
  const { chooseClockOn, chooseSwitch, variations, sheet: stageSheet } = useClockOnTarget(jobId, currentUserId, { hideVariations });
  // The server knows variation_id (0120, draft) once a read came back with it.
  // Remembered for the session (variationColumnSeen), so the variation
  // controls still work offline after one online read this session.
  const [variationColumn, setVariationColumn] = useState(variationColumnSeen);
  const [movingId, setMovingId] = useState<string | null>(null);
  const layer = useDataLayer();
  const isAdmin = role === "admin";
  // Office/admin only (web parity): who hours can be logged for, and the
  // site's pin for the clock-location flag. Read online; offline they are
  // simply absent (the picker hides, no flag shows).
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [sitePin, setSitePin] = useState<SitePin | null>(null);

  useEffect(() => {
    if (!isOffice) {
      setStaff([]);
      setSitePin(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        if (!(await netInfoConnectivity.isOnline())) return;
        const [staffRes, jobRes] = await Promise.all([
          supabase.from("profiles").select("id, full_name").eq("is_active", true).order("full_name"),
          supabase.from("jobs").select("sites(site_lat, site_lng, geofence_radius_m)").eq("id", jobId).maybeSingle(),
        ]);
        if (cancelled) return;
        if (!staffRes.error) setStaff((staffRes.data ?? []) as StaffOption[]);
        const site = (jobRes.data as { sites: { site_lat: number | null; site_lng: number | null; geofence_radius_m: number | null } | null } | null)?.sites;
        if (!jobRes.error && site) setSitePin({ lat: site.site_lat, lng: site.site_lng, fenceM: site.geofence_radius_m });
      } catch {
        // Extras only: the tab works without them.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOffice, jobId]);

  // Reads refresh from the server only when online. Offline, local state (which
  // includes optimistic writes queued in the outbox) is authoritative. Even
  // online, we MERGE rather than replace, so an optimistic row whose write is
  // still pending isn't wiped by a reload that races the sync.
  //
  // A failed load must NOT land here as an empty list: this list renders "No
  // time logged yet", and a technician who reads that when the query actually
  // broke concludes their hours were never recorded. So the query error is
  // raised rather than dropped, and every rejection on this path (the
  // connectivity probe and the outbox scan included) is caught into `error`,
  // which the render checks before it draws the log.
  const loadEntries = useCallback(async () => {
    try {
      setError(null);
      if (!(await netInfoConnectivity.isOnline())) return;
      // Explicit columns, NOT `*` — migration 0045 uses column-level SELECT
      // grants, under which `select *` is refused outright. See
      // lib/timeEntryColumns.ts. With 0120's variation_id (draft); a database
      // without it is read without, and every entry is the stage's.
      const read = (columns: string) =>
        supabase
          .from("time_entries")
          .select(columns as typeof TIME_ENTRY_SELECT_WITH_STAFF)
          .eq("job_id", jobId)
          .order("clock_in", { ascending: false });
      let res = await read(TIME_ENTRY_SELECT_WITH_STAFF_AND_VARIATION);
      const hasColumn = !(res.error && isMissingVariationColumn(res.error));
      if (!hasColumn) res = await read(TIME_ENTRY_SELECT_WITH_STAFF);
      const rows = unwrapRows(res as never, "JobTimeTab.loadEntries") as unknown as TimeEntry[];
      variationColumnSeen = hasColumn;
      setVariationColumn(hasColumn);
      const pending = layer ? await layer.outbox.pendingRowIds() : new Set<string>();
      setEntries((prev) => reconcileRows(prev, rows, pending));
    } catch (e) {
      setError(e);
    }
  }, [jobId, layer]);

  // Reconcile with the server after each sync drain completes (queued writes
  // have actually landed) — not on a was-online guess.
  useSyncSettled(loadEntries);

  // The stage list is an allocation aid, not the point of this tab: clocking on
  // and off (including fully offline, before the local DB has synced, which is
  // exactly when this read fails) has to keep working without it. So a failure
  // degrades instead of taking the tab down — but it is CAUGHT, and it is SAID,
  // because a stage picker that is missing because the read broke looks
  // identical to one missing because the job has no PO stages.
  const loadCostCenters = useCallback(async () => {
    try {
      setCostCentersFailed(false);
      setCostCenters(await getJobCostCentres(jobId));
    } catch {
      setCostCentersFailed(true);
    }
  }, [jobId]);

  useEffect(() => {
    void loadEntries();
    void loadCostCenters();
  }, [loadEntries, loadCostCenters]);

  const myOpenEntry = entries.find((e) => e.staff_id === currentUserId && e.entry_type !== "travel" && !e.clock_out);
  const workEntries = entries.filter((e) => e.entry_type !== "travel");
  const travelEntries = entries.filter((e) => e.entry_type === "travel");
  const totalHours = workEntries.reduce((sum, e) => sum + (e.hours ? Number(e.hours) : 0), 0);
  const totalTravelHours = travelEntries.reduce((sum, e) => sum + (e.hours ? Number(e.hours) : 0), 0);

  async function clockIn(opts?: { toVariation?: boolean }) {
    if (myOpenEntry || loading || !timeClock.ready) return;
    setLoading(true);
    // Their booking's stage; with none and several open stages it asks
    // (never a completed stage) — and the job's open variations are offered
    // (0120, draft) — components/job/clock-on-stage-picker.tsx.
    const pick = await chooseClockOn(myBookings, scheduledCostCenterId, { force: opts?.toVariation });
    if (pick === undefined) {
      setLoading(false);
      return;
    }
    const now = new Date();
    const clockInIso = now.toISOString();
    // Where the phone is (0092): a few seconds at most, never blocks.
    const fix = await currentFix(3000);
    const { id, variationId } = await timeClock.clockIn({
      jobId,
      staffId: currentUserId,
      costCenterId: pick.costCenterId,
      variationId: pick.variationId,
      newVariation: pick.newVariation,
      fix,
    });
    // Optimistic: show immediately (this is also the offline display path). The
    // server row reconciles in via useSyncSettled once the write lands.
    setEntries((prev) => [optimisticEntry(id, currentUserId, clockInIso, pick.costCenterId, variationId), ...prev]);
    setLoading(false);
    // No map pin on this site? Offer to save this fix (asks, once per job).
    void offerSitePinAfterClockOn(jobId, fix);
  }

  async function clockOut(opts?: { anyway?: boolean }) {
    const open = myOpenEntry;
    if (!open || loading || !timeClock.ready) return;
    // On a camera inspection stage with no report up today: warn, never block
    // (Justin's notebook, 8 Dec 2026 — Finish / Stage complete do block).
    if (!opts?.anyway && open.cost_center_id) {
      const stages = await Promise.race([listJobClockStages(jobId), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
      const camera = cameraStagesAmong((stages ?? []).map((st) => ({ id: st.id, name: st.name, companyName: st.costCentre })), [open.cost_center_id]);
      if (camera.length > 0 && (await cameraReportToday(jobId)) !== true) {
        Alert.alert("Camera report not uploaded", CAMERA_REPORT_CLOCK_OFF_WARNING, [
          { text: "Cancel", style: "cancel" },
          { text: "Clock off anyway", onPress: () => void clockOut({ anyway: true }) },
        ]);
        return;
      }
    }
    setLoading(true);
    try {
      await timeClock.clockOut({ entryId: open.id, clockInIso: open.clock_in, fix: await currentFix(3000) });
    } catch (e) {
      setLoading(false);
      toast.error(`Can't clock off like this: ${userMessage(e, "The clock-off couldn't be saved.")}`);
      return;
    }
    const clockOutIso = new Date().toISOString();
    const hours = hoursBetween(open.clock_in, clockOutIso);
    setEntries((prev) => prev.map((e) => (e.id === open.id ? { ...e, clock_out: clockOutIso, hours } : e)));
    setLoading(false);
  }

  // "Switch to a variation" / "Back to the stage" while clocked on (0120,
  // draft): the open entry ends and a new one starts at the same instant,
  // through the outbox (works offline).
  async function switchVariation() {
    const open = myOpenEntry;
    if (!open || loading || !timeClock.ready) return;
    setLoading(true);
    try {
      const pick = await chooseSwitch({ variation_id: open.variation_id ?? null, cost_center_id: open.cost_center_id });
      if (pick === undefined) return;
      const plan = planClockSwitch(open, { costCenterId: pick.costCenterId, variationId: pick.newVariation ? "new" : pick.variationId }, new Date().toISOString());
      if (!plan) return;
      const fix = await currentFix(3000);
      const { id, variationId } = await timeClock.switchClock({
        open: { id: open.id, jobId, staffId: currentUserId, clockInIso: open.clock_in },
        atIso: plan.clockOutIso,
        costCenterId: pick.costCenterId,
        variationId: pick.variationId,
        newVariation: pick.newVariation,
        fix,
      });
      const hours = hoursBetween(open.clock_in, plan.clockOutIso);
      setEntries((prev) => [
        optimisticEntry(id, currentUserId, plan.clockInIso, pick.costCenterId, variationId),
        ...prev.map((e) => (e.id === open.id ? { ...e, clock_out: plan.clockOutIso, hours } : e)),
      ]);
    } catch (e) {
      toast.error(`Can't switch like this: ${userMessage(e, "The switch couldn't be saved.")}`);
    } finally {
      setLoading(false);
    }
  }

  // Move an entry onto a variation or back to the stage (0120, draft): their
  // own entries for a technician, anyone's for office/admin.
  async function moveVariation(entryId: string, variationId: string | null) {
    if (!timeClock.ready) return;
    setMovingId(entryId);
    await timeClock.setVariation(entryId, variationId);
    setMovingId(null);
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, variation_id: variationId } : e)));
  }

  async function assignCostCenter(entryId: string, costCenterId: string | null) {
    if (!timeClock.ready) return;
    setAssigningId(entryId);
    await timeClock.assignCostCenter(entryId, costCenterId);
    setAssigningId(null);
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, cost_center_id: costCenterId } : e)));
  }

  // Self-service correction flow: a tech can adjust the start/end time of
  // their own entries, or add a brand-new backdated entry, for whenever the
  // auto clock-in/out (geofencing) didn't fire, or fired at the wrong time.
  function openEditEntry(entry: TimeEntry) {
    // Office/admin can correct anyone's entry (RLS 0030 lets them).
    if (!canEditEntry(entry, currentUserId, isOffice) || saving) return;
    setEditing({
      mode: "edit",
      entryId: entry.id,
      entryType: entry.entry_type === "travel" ? "travel" : "work",
      clockIn: new Date(entry.clock_in),
      clockOut: entry.clock_out ? new Date(entry.clock_out) : null,
      costCenterId: entry.cost_center_id,
      staffId: entry.staff_id,
      rate: "keep",
    });
  }

  const editRequestHandled = useRef<string | null>(null);
  useEffect(() => {
    if (!editEntryId || editRequestHandled.current === editEntryId) return;
    const target = entries.find((e) => e.id === editEntryId);
    if (!target) return;
    editRequestHandled.current = editEntryId;
    openEditEntry(target);
    // openEditEntry reads current state; run only when the entries or the request change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editEntryId, entries]);

  function openAddManualEntry() {
    if (saving) return;
    const now = new Date();
    setEditing({ mode: "add", entryType: "work", clockIn: now, clockOut: now, costCenterId: null, staffId: currentUserId, rate: "auto" });
  }

  async function saveEditing() {
    if (!editing || saving || !timeClock.ready) return;
    setSaving(true);
    const clockInIso = editing.clockIn.toISOString();
    const clockOutIso = editing.clockOut ? editing.clockOut.toISOString() : null;
    const hours = clockOutIso ? hoursBetween(clockInIso, clockOutIso) : null;
    const nowIso = new Date().toISOString();
    // Only office/admin may log for someone else; anyone else always logs for themselves.
    const staffId = isOffice ? editing.staffId : currentUserId;
    const staffName = staffId === currentUserId ? "You" : staff.find((s) => s.id === staffId)?.full_name ?? "—";
    const costCenterId = editing.entryType === "travel" ? null : editing.costCenterId;
    const rateOverride = rateOverrideFor(editing.rate, { isAdmin, entryType: editing.entryType });

    if (editing.mode === "add") {
      const { id } = await timeClock.addManual({
        jobId,
        staffId,
        editorId: currentUserId,
        entryType: editing.entryType,
        clockInIso,
        clockOutIso,
        costCenterId,
        ...(rateOverride !== undefined ? { rateOverride } : {}),
      });
      const optimistic: TimeEntry = {
        id,
        staff_id: staffId,
        clock_in: clockInIso,
        clock_out: clockOutIso,
        hours,
        auto_clocked: false,
        entry_type: editing.entryType,
        cost_center_id: costCenterId,
        edited_at: nowIso,
        profiles: { full_name: staffName },
      };
      setEntries((prev) => [optimistic, ...prev]);
    } else if (editing.entryId) {
      const entryId = editing.entryId;
      const original = entries.find((e) => e.id === entryId);
      const reassigned = isOffice && original && original.staff_id !== staffId;
      await timeClock.editEntry({
        entryId,
        editorId: currentUserId,
        clockInIso,
        clockOutIso,
        costCenterId,
        ...(reassigned ? { staffId } : {}),
        ...(rateOverride !== undefined ? { rateOverride } : {}),
      });
      setEntries((prev) =>
        prev.map((e) =>
          e.id === entryId
            ? {
                ...e,
                clock_in: clockInIso,
                clock_out: clockOutIso,
                hours,
                cost_center_id: costCenterId,
                edited_at: nowIso,
                ...(reassigned ? { staff_id: staffId, profiles: { full_name: staffName } } : {}),
              }
            : e
        )
      );
    }
    setSaving(false);
    setEditing(null);
  }

  async function deleteEditing() {
    if (!editing?.entryId || saving || !timeClock.ready) return;
    setSaving(true);
    const entryId = editing.entryId;
    // Pass the job so the billing reconcile can run after the row is gone (Q6).
    await timeClock.remove(entryId, jobId);
    setEntries((prev) => prev.filter((e) => e.id !== entryId));
    setSaving(false);
    setEditing(null);
  }

  // Checked BEFORE the log renders, so a failed load can never fall through to
  // "No time logged yet". Telling a technician there are no hours on the job
  // when the read broke is the confusion this change exists to remove.
  if (error) {
    return (
      <View style={styles.container}>
        <ScreenError
          error={error}
          onRetry={() => {
            void loadEntries();
            void loadCostCenters();
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {stageSheet}
      <View style={styles.clockRow}>
        {!myOpenEntry ? (
          <>
            <TouchableOpacity testID="clock-in" accessibilityRole="button" accessibilityLabel="Clock on" style={styles.clockInButton} onPress={() => void clockIn()} disabled={loading}>
              <Text style={styles.clockInText}>{loading ? "..." : "Clock In"}</Text>
            </TouchableOpacity>
            {variationColumn && !hideVariations && (
              <TouchableOpacity onPress={() => void clockIn({ toVariation: true })} disabled={loading} accessibilityLabel="Clock on to a variation">
                <Text style={styles.linkText}>Clock on to a variation…</Text>
              </TouchableOpacity>
            )}
          </>
        ) : (
          <>
            <TouchableOpacity testID="clock-out" accessibilityRole="button" accessibilityLabel="Clock off" style={styles.clockOutButton} onPress={() => void clockOut()} disabled={loading}>
              <Text style={styles.clockOutText}>{loading ? "..." : "Clock Out"}</Text>
            </TouchableOpacity>
            <Text style={styles.sinceText}>Since {formatTime(myOpenEntry.clock_in)}</Text>
          </>
        )}
      </View>
      {myOpenEntry && variationColumn && !hideVariations && (
        <View style={styles.switchRow}>
          {myOpenEntry.variation_id && (
            <Text style={styles.onVariation}>
              On a variation: {variations?.find((v) => v.id === myOpenEntry.variation_id)?.name ?? "Variation"}
            </Text>
          )}
          <TouchableOpacity accessibilityRole="button" style={styles.switchButton} onPress={() => void switchVariation()} disabled={loading} accessibilityLabel="Switch to a variation">
            <Ionicons name="swap-horizontal" size={16} color={colors.orange700} />
            <Text style={styles.switchButtonText}>{myOpenEntry.variation_id ? "Switch variation / back to the stage" : "Switch to a variation (e.g. hit rock)"}</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.logHeader}>
        <Text style={styles.logTitle}>Time Log</Text>
        {entries.length > 0 && (
          <Text style={styles.logTotal}>
            {totalHours.toFixed(1)}h total
            {totalTravelHours > 0 ? `  ·  ${totalTravelHours.toFixed(1)}h travel` : ""}
          </Text>
        )}
      </View>
      <TouchableOpacity accessibilityRole="button" style={styles.addManualButton} onPress={openAddManualEntry}>
        <Ionicons name="add-circle-outline" size={16} color={colors.blue600} />
        <Text style={styles.addManualButtonText}>Add manual entry</Text>
      </TouchableOpacity>
      <Text style={styles.addManualHint}>Use this if auto clock-in/out didn&apos;t fire correctly — tap an entry below to correct it.</Text>
      {costCentersFailed && (
        <TouchableOpacity onPress={loadCostCenters}>
          <Text style={styles.errorText}>Couldn&apos;t load PO stages — time still logs without one. Tap to retry.</Text>
        </TouchableOpacity>
      )}

      <FlatList
        data={entries}
        keyExtractor={(e) => e.id}
        scrollEnabled={false}
        ListEmptyComponent={<Text style={styles.emptyText}>No time logged yet</Text>}
        renderItem={({ item }) => {
          const isTravel = item.entry_type === "travel";
          const canEdit = canEditEntry(item, currentUserId, isOffice);
          // Office/admin: how far from the site each clock-on/off was (0092). A flag, never a block.
          const on = isOffice && !isTravel ? clockPlace({ lat: item.clock_in_lat, lng: item.clock_in_lng, accuracy: item.clock_in_accuracy }, sitePin) : null;
          const off = isOffice && !isTravel ? clockPlace({ lat: item.clock_out_lat, lng: item.clock_out_lng, accuracy: item.clock_out_accuracy }, sitePin) : null;
          return (
            <View style={[styles.entryRow, isTravel && styles.entryRowTravel]}>
              <TouchableOpacity
                style={styles.entryTopRow}
                activeOpacity={canEdit ? 0.6 : 1}
                onPress={() => openEditEntry(item)}
                disabled={!canEdit}
              >
                <View>
                  <Text style={styles.entryName}>
                    {item.profiles?.full_name ?? "—"}
                    {isTravel ? " (travel)" : item.auto_clocked ? " (auto)" : ""}
                    {item.edited_at ? " · edited" : ""}
                  </Text>
                  <Text style={styles.entryDate}>{formatDate(item.clock_in)}</Text>
                </View>
                <View style={styles.entryTimeRow}>
                  <Text style={styles.entryTime}>
                    {formatTime(item.clock_in)} → {item.clock_out ? formatTime(item.clock_out) : "now"}
                    {item.hours != null ? `  ${Number(item.hours).toFixed(1)}h` : ""}
                  </Text>
                  {canEdit && <Ionicons name="pencil" size={12} color={colors.slate400} />}
                </View>
              </TouchableOpacity>
              {(on || off) && (
                <View style={styles.placeRow}>
                  {on && <Text style={[styles.placeText, on.outside && styles.placeWarn]}>{on.outside ? "⚠ " : ""}In: {on.label}</Text>}
                  {off && <Text style={[styles.placeText, off.outside && styles.placeWarn]}>{off.outside ? "⚠ " : ""}Out: {off.label}</Text>}
                </View>
              )}
              {!isTravel && costCenters.length > 0 && (
                <CostCenterPicker
                  value={item.cost_center_id}
                  options={costCenters}
                  disabled={assigningId === item.id}
                  onChange={(v) => assignCostCenter(item.id, v)}
                />
              )}
              {!isTravel && variationColumn && !hideVariations && (item.variation_id || (variations ?? []).some(isOpenVariation)) && (
                <VariationPicker
                  value={item.variation_id ?? null}
                  variations={variations ?? []}
                  disabled={!canEdit || movingId === item.id}
                  onChange={(v) => void moveVariation(item.id, v)}
                />
              )}
            </View>
          );
        }}
      />

      <TimeEntryModal
        visible={!!editing}
        editing={editing}
        costCenters={costCenters}
        staff={isOffice ? staff : []}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
        onChange={setEditing}
        onCancel={() => setEditing(null)}
        onSave={saveEditing}
        onDelete={editing?.mode === "edit" ? deleteEditing : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  clockRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16 },
  clockInButton: { backgroundColor: colors.blue600, borderRadius: 12, paddingHorizontal: 24, minHeight: MAIN_ACTION_HEIGHT, minWidth: 140, alignItems: "center", justifyContent: "center" },
  clockInText: { color: "#fff", fontWeight: "700", fontSize: 17 },
  clockOutButton: { backgroundColor: colors.red100, borderRadius: 12, paddingHorizontal: 24, minHeight: MAIN_ACTION_HEIGHT, minWidth: 140, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.red600 },
  clockOutText: { color: colors.red600, fontWeight: "700", fontSize: 17 },
  sinceText: { color: colors.green600, fontWeight: "600", fontSize: 13 },
  logHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  logTitle: { fontSize: 13, fontWeight: "700", color: colors.slate700 },
  logTotal: { fontSize: 13, fontWeight: "700", color: colors.slate900 },
  entryRow: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    gap: 8,
  },
  entryTopRow: { flexDirection: "row", justifyContent: "space-between" },
  entryRowTravel: {
    backgroundColor: colors.blue100,
    borderColor: colors.blue100,
  },
  entryName: { fontSize: 13, fontWeight: "600", color: colors.slate700 },
  entryDate: { fontSize: 11, color: colors.slate400, marginTop: 2 },
  entryTime: { fontSize: 12, color: colors.slate500 },
  entryTimeRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  emptyText: { textAlign: "center", color: colors.slate400, marginTop: 20, fontSize: 13 },
  addManualButton: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 },
  addManualButtonText: { fontSize: 14, fontWeight: "600", color: colors.blue600 },
  addManualHint: { fontSize: 11, color: colors.slate400, marginBottom: 12 },
  stageField: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    backgroundColor: colors.bg,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  stageFieldDisabled: { opacity: 0.5 },
  stageFieldText: { fontSize: 12, color: colors.slate700, fontWeight: "500", flexShrink: 1, marginRight: 6 },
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
  editSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    paddingBottom: 28,
  },
  editHint: { fontSize: 12, color: colors.slate400, marginTop: -4, marginBottom: 16 },
  fieldGroup: { marginBottom: 14 },
  fieldLabel: { fontSize: 11, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 6 },
  linkText: { fontSize: 14, color: colors.blue600, fontWeight: "600", marginBottom: 14 },
  errorText: { fontSize: 12, color: colors.red600, marginBottom: 10 },
  hoursPreview: { fontSize: 20, fontWeight: "700", color: colors.slate900, marginBottom: 14 },
  editActions: { flexDirection: "row", gap: 10, marginTop: 8 },
  deleteButton: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.red100, borderWidth: 1, borderColor: colors.red600, minHeight: MIN_TOUCH, justifyContent: "center" },
  deleteButtonText: { color: colors.red600, fontWeight: "600", fontSize: 14 },
  cancelButton: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.bg, alignItems: "center", borderWidth: 1, borderColor: colors.border, minHeight: MIN_TOUCH, justifyContent: "center" },
  cancelButtonText: { color: colors.slate700, fontWeight: "600", fontSize: 14 },
  saveButton: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.blue600, alignItems: "center", minHeight: MIN_TOUCH, justifyContent: "center" },
  saveButtonDisabled: { opacity: 0.5 },
  saveButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },
  editScroll: { maxHeight: 480 },
  editHintSmall: { fontSize: 11, color: colors.slate400, marginTop: 6 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, minHeight: MIN_TOUCH, justifyContent: "center" },
  chipActive: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.slate700 },
  chipTextActive: { color: "#fff" },
  placeRow: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  placeText: { fontSize: 11, color: colors.slate500 },
  placeWarn: { color: colors.orange700, fontWeight: "700" },
  variationField: { borderColor: colors.orange700, backgroundColor: colors.orange100 },
  switchRow: { gap: 6, marginTop: -6, marginBottom: 14 },
  onVariation: { fontSize: 13, fontWeight: "700", color: colors.orange700 },
  switchButton: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.orange100, minHeight: MIN_TOUCH, justifyContent: "center" },
  switchButtonText: { fontSize: 14, fontWeight: "600", color: colors.orange700 },
});
