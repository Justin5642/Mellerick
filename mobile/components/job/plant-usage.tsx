import { useCallback, useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator } from "react-native";
import { colors, MIN_TOUCH } from "../../lib/theme";
import { dayRatedTools, defaultPlantLine, hourlyPlant, loadPlant, logPlant, logToolDay, removeToolDay, type PlantState } from "../../lib/plantUsage";

// Truck & plant on the Time tab (Stage 7, 31 Oct 2026): the driver logs a
// cartage run — hours and/or loads — against the job's cost centre, the
// Transport line by default for a vehicle. Big steppers, no typing: the crew
// are often in gloves. Names only; no costs on the phone.
//
// Tools used today (migration 0100): the small plant & equipment list — demo
// saw, compactors, core drill... One tap ticks a tool as used on this job
// today (one full day at its day rate, worked out on the server); tapping your
// own tick again removes it. Hired-in tools aren't here: their hire invoice
// goes on the job instead (Justin, 14 Nov 2026).

function Stepper({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepLabel}>{label}</Text>
      <View style={styles.stepRow}>
        <TouchableOpacity accessibilityRole="button" style={styles.stepBtn} onPress={() => onChange(Math.max(0, Math.round((value - step) * 10) / 10))} accessibilityLabel={`Less ${label}`}>
          <Text style={styles.stepBtnText}>−</Text>
        </TouchableOpacity>
        <Text style={styles.stepValue}>{value}</Text>
        <TouchableOpacity accessibilityRole="button" style={styles.stepBtn} onPress={() => onChange(Math.round((value + step) * 10) / 10)} accessibilityLabel={`More ${label}`}>
          <Text style={styles.stepBtnText}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export function JobPlantUsage({ jobId }: { jobId: string }) {
  const [state, setState] = useState<PlantState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [equipmentId, setEquipmentId] = useState<string | null>(null);
  const [lineId, setLineId] = useState<string | null>(null);
  const [hours, setHours] = useState(0);
  const [loads, setLoads] = useState(0);
  const [saving, setSaving] = useState(false);
  const [toolBusy, setToolBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setState(await loadPlant(jobId));
    } catch (e: any) {
      setError(e?.message ?? "Couldn't load truck and plant.");
    }
  }, [jobId]);

  useEffect(() => {
    void load();
  }, [load]);

  function pick(id: string) {
    setEquipmentId(id);
    const eq = state?.equipment.find((e) => e.id === id);
    setLineId(defaultPlantLine(eq?.category, state?.lines ?? []));
  }

  async function save() {
    if (!equipmentId) return Alert.alert("Pick the truck or machine");
    if (hours === 0 && loads === 0) return Alert.alert("Enter the hours, the loads, or both");
    setSaving(true);
    try {
      await logPlant(jobId, { equipmentId, hours, loads, costCenterId: lineId });
      setOpen(false);
      setEquipmentId(null);
      setLineId(null);
      setHours(0);
      setLoads(0);
      await load();
    } catch (e: any) {
      Alert.alert("Not saved", e?.message ?? "Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleTool(equipmentId: string, name: string) {
    if (toolBusy) return;
    const tick = state?.toolsToday?.find((t) => t.equipmentId === equipmentId);
    if (tick && !tick.mine) {
      return Alert.alert(name, `Already ticked today${tick.loggedBy ? ` by ${tick.loggedBy}` : ""}. It only counts once per day.`);
    }
    setToolBusy(equipmentId);
    try {
      if (tick) await removeToolDay(jobId, tick.id);
      else await logToolDay(jobId, equipmentId);
      await load();
    } catch (e: any) {
      Alert.alert("Not saved", e?.message ?? "Try again.");
    } finally {
      setToolBusy(null);
    }
  }

  const tools = state ? dayRatedTools(state.equipment) : [];
  const ticked = new Set((state?.toolsToday ?? []).map((t) => t.equipmentId));

  const lineName = (id: string | null) => (id ? state?.lines.find((l) => l.id === id)?.name ?? "cost centre" : "Not tagged");

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>{"Truck & plant"}</Text>
      {error && (
        <TouchableOpacity onPress={load}>
          <Text style={styles.error}>{error} Tap to try again.</Text>
        </TouchableOpacity>
      )}
      {!state && !error && <ActivityIndicator color={colors.blue600} />}

      {state && tools.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Tools used today</Text>
          <View style={styles.chipRow}>
            {tools.map((t) => {
              const on = ticked.has(t.id);
              return (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.toolChip, on && styles.toolChipOn]}
                  onPress={() => toggleTool(t.id, t.name)}
                  disabled={toolBusy !== null}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, busy: toolBusy === t.id }}
                  accessibilityLabel={`${t.name}, ${on ? "used today" : "not used today"}`}
                >
                  <Text style={[styles.toolChipText, on && styles.toolChipTextOn]}>
                    {toolBusy === t.id ? "…" : on ? "✓ " : ""}{t.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.meta}>Tap each tool you used on this job today. Tap again to undo.</Text>
        </View>
      )}

      {state && !open && (
        <TouchableOpacity accessibilityRole="button" style={styles.addButton} onPress={() => setOpen(true)} accessibilityLabel="Log truck or plant">
          <Text style={styles.addButtonText}>+ Log truck / plant</Text>
        </TouchableOpacity>
      )}

      {state && open && (
        <View style={{ gap: 10 }}>
          <Text style={styles.label}>Truck or machine</Text>
          <View style={styles.chipRow}>
            {hourlyPlant(state.equipment).map((e) => (
              <TouchableOpacity accessibilityRole="button" key={e.id} style={[styles.chip, equipmentId === e.id && styles.chipActive]} onPress={() => pick(e.id)}>
                <Text style={[styles.chipText, equipmentId === e.id && styles.chipTextActive]}>{e.name}</Text>
              </TouchableOpacity>
            ))}
            {hourlyPlant(state.equipment).length === 0 && <Text style={styles.meta}>No trucks or plant set up yet. Ask the office.</Text>}
          </View>

          <Text style={styles.label}>Cost centre</Text>
          <View style={styles.chipRow}>
            {state.lines.map((l) => (
              <TouchableOpacity accessibilityRole="button" key={l.id} style={[styles.chip, lineId === l.id && styles.chipActive]} onPress={() => setLineId(l.id)}>
                <Text style={[styles.chipText, lineId === l.id && styles.chipTextActive]}>{l.name}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.stepPair}>
            <Stepper label="Hours" value={hours} step={0.5} onChange={setHours} />
            <Stepper label="Loads" value={loads} step={1} onChange={setLoads} />
          </View>

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancel} onPress={() => setOpen(false)}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.save} onPress={save} disabled={saving}>
              <Text style={styles.saveText}>{saving ? "Saving…" : "Save"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {state?.usage.filter((u) => !u.days).map((u) => (
        <Text key={u.id} style={styles.meta}>
          {[u.equipment, u.hours ? `${u.hours}h` : null, u.loads ? `${u.loads} load${u.loads === 1 ? "" : "s"}` : null, lineName(u.costCenterId), new Date(u.date).toLocaleDateString("en-AU"), u.loggedBy]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, marginBottom: 16, padding: 12, borderRadius: 12, backgroundColor: "#fff", borderWidth: 1, borderColor: colors.border, gap: 8 },
  heading: { fontSize: 13, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", letterSpacing: 0.5 },
  error: { fontSize: 13, color: colors.red600 },
  addButton: { paddingVertical: 14, borderRadius: 10, alignItems: "center", backgroundColor: colors.slate100 },
  addButtonText: { fontSize: 16, fontWeight: "700", color: colors.slate700 },
  label: { fontSize: 13, fontWeight: "700", color: colors.slate700 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border, minHeight: MIN_TOUCH, justifyContent: "center" },
  chipActive: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.slate700 },
  chipTextActive: { color: "#fff" },
  toolChip: { minHeight: 48, justifyContent: "center", paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.bg, borderWidth: 2, borderColor: colors.border },
  toolChipOn: { backgroundColor: "#dcfce7", borderColor: "#16a34a" },
  toolChipText: { fontSize: 15, fontWeight: "600", color: colors.slate700 },
  toolChipTextOn: { color: "#166534", fontWeight: "700" },
  stepPair: { flexDirection: "row", gap: 12 },
  stepper: { flex: 1, gap: 4 },
  stepLabel: { fontSize: 13, fontWeight: "700", color: colors.slate700 },
  stepRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  stepBtn: { width: 52, height: 52, alignItems: "center", justifyContent: "center" },
  stepBtnText: { fontSize: 26, fontWeight: "700", color: colors.blue600 },
  stepValue: { fontSize: 20, fontWeight: "700", color: colors.slate900 },
  actions: { flexDirection: "row", gap: 10 },
  cancel: { flex: 1, paddingVertical: 14, borderRadius: 10, alignItems: "center", backgroundColor: colors.slate100 },
  cancelText: { fontSize: 16, fontWeight: "700", color: colors.slate700 },
  save: { flex: 2, paddingVertical: 14, borderRadius: 10, alignItems: "center", backgroundColor: colors.blue600 },
  saveText: { fontSize: 16, fontWeight: "700", color: "#fff" },
  meta: { fontSize: 12, color: colors.slate500 },
});
