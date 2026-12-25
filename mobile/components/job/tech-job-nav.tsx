// The technician's job screen navigation (UX audit, Dec 2026). Eleven tabs in
// a sideways-scrolling strip were too many to find on site, in gloves. A
// technician now gets:
//   Today   — big buttons (Clock, Photo, Note, Finish, Extra work) above the Overview
//   Extras  — Day Works, Orders, Extra work (or Variations until 0144, a draft not applied yet, is in), Mistakes
//   All     — every section, for the rest (Time, Documents, …)
// Office and admin keep the full tab strip. Which sections exist is still
// decided by the job screen (on the job, view-only, role) — this only lays
// them out.

import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, MAIN_ACTION_HEIGHT, MIN_TOUCH } from "../../lib/theme";

export interface NavSection<K extends string = string> {
  key: K;
  label: string;
}

/** Grouped under "Extras" for technicians. */
export const EXTRAS_KEYS = new Set(["dayworks", "orders", "variations", "extrawork", "mistakes"]);

/** Which top-level button lights up for a section. */
export function techNavGroup(key: string): "today" | "extras" | "all" {
  if (key === "overview") return "today";
  if (EXTRAS_KEYS.has(key)) return "extras";
  return "all";
}

export function TechNavBar<K extends string>({
  active,
  sections,
  onOpenMenu,
  onToday,
}: {
  active: K;
  sections: readonly NavSection<K>[];
  onOpenMenu: (menu: "extras" | "all") => void;
  onToday: () => void;
}) {
  const group = techNavGroup(active);
  const hasExtras = sections.some((s) => EXTRAS_KEYS.has(s.key));
  const current = sections.find((s) => s.key === active);
  const btn = (key: "today" | "extras" | "all", label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={[styles.navBtn, group === key && styles.navBtnActive]}
      accessibilityRole="tab"
      accessibilityState={{ selected: group === key }}
      accessibilityLabel={key === "today" ? "Today" : `${label} menu`}
    >
      <Ionicons name={icon} size={18} color={group === key ? "#fff" : colors.slate700} />
      <Text style={[styles.navText, group === key && styles.navTextActive]} maxFontSizeMultiplier={1.3}>
        {label}
        {key !== "today" ? " ▾" : ""}
      </Text>
    </Pressable>
  );
  return (
    <View style={styles.wrap}>
      <View style={styles.row} accessibilityRole="tablist">
        {btn("today", "Today", "home-outline", onToday)}
        {hasExtras && btn("extras", "Extras", "construct-outline", () => onOpenMenu("extras"))}
        {btn("all", "All", "apps-outline", () => onOpenMenu("all"))}
      </View>
      {group !== "today" && current ? (
        <Text style={styles.crumb} maxFontSizeMultiplier={1.3} accessibilityRole="header">
          {current.label}
        </Text>
      ) : null}
    </View>
  );
}

export function TechNavMenu<K extends string>({
  open,
  title,
  sections,
  active,
  onPick,
  onClose,
}: {
  open: boolean;
  title: string;
  sections: readonly NavSection<K>[];
  active: K;
  onPick: (key: K) => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close menu" />
      <View style={styles.sheet}>
        <Text style={styles.sheetTitle} accessibilityRole="header">
          {title}
        </Text>
        <ScrollView>
          {sections.map((s) => (
            <Pressable
              key={s.key}
              style={[styles.item, s.key === active && styles.itemActive]}
              onPress={() => {
                onPick(s.key);
                onClose();
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: s.key === active }}
            >
              <Text style={[styles.itemText, s.key === active && styles.itemTextActive]} maxFontSizeMultiplier={1.4}>
                {s.label}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.slate400} />
            </Pressable>
          ))}
        </ScrollView>
        <Pressable style={styles.cancel} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel">
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

export type TodayAction = "clock" | "photo" | "note" | "finish" | "extra";

/** The big buttons on a technician's Today home. */
export function TodayActions({
  clockedOn,
  onAction,
  canFinish,
  photoNote = null,
  extraWork = false,
}: {
  clockedOn: boolean;
  onAction: (a: TodayAction) => void;
  canFinish: boolean;
  /** Show the Extra work button (0144, draft — switched on, on the job). */
  extraWork?: boolean;
  /** "2 waiting to upload" under the Photo button, or null. */
  photoNote?: string | null;
}) {
  const items: { key: TodayAction; label: string; icon: keyof typeof Ionicons.glyphMap; tone?: "red"; note?: string | null }[] = [
    clockedOn ? { key: "clock", label: "Clock off", icon: "stop-circle-outline", tone: "red" } : { key: "clock", label: "Clock on", icon: "play-circle-outline" },
    { key: "photo", label: "Photo", icon: "camera-outline", note: photoNote },
    { key: "note", label: "Note", icon: "create-outline" },
    ...(canFinish ? [{ key: "finish" as const, label: "Finish", icon: "checkmark-done-outline" as const }] : []),
    ...(extraWork ? [{ key: "extra" as const, label: "Extra work", icon: "add-circle-outline" as const }] : []),
  ];
  return (
    <View style={styles.grid}>
      {items.map((it) => (
        <Pressable
          key={it.key}
          onPress={() => onAction(it.key)}
          style={[styles.big, it.tone === "red" && styles.bigRed]}
          accessibilityRole="button"
          accessibilityLabel={it.note ? `${it.label}, ${it.note}` : it.label}
        >
          <Ionicons name={it.icon} size={28} color={it.tone === "red" ? colors.red600 : colors.blue600} />
          <Text style={[styles.bigText, it.tone === "red" && styles.bigTextRed]} maxFontSizeMultiplier={1.3}>
            {it.label}
          </Text>
          {it.note ? (
            <Text style={styles.bigNote} maxFontSizeMultiplier={1.3} numberOfLines={1}>
              {it.note}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderBottomWidth: 1, borderBottomColor: colors.border, marginTop: 12, paddingHorizontal: 12, paddingBottom: 8 },
  row: { flexDirection: "row", gap: 8 },
  navBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: MIN_TOUCH,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  navBtnActive: { backgroundColor: colors.blue600, borderColor: colors.blue600 },
  navText: { fontSize: 15, fontWeight: "700", color: colors.slate700 },
  navTextActive: { color: "#fff" },
  crumb: { fontSize: 15, fontWeight: "800", color: colors.slate900, marginTop: 8 },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.4)" },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 32, maxHeight: "75%" },
  sheetTitle: { fontSize: 17, fontWeight: "800", color: colors.slate900, marginBottom: 8 },
  item: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, paddingHorizontal: 12, borderRadius: 10 },
  itemActive: { backgroundColor: colors.blue100 },
  itemText: { fontSize: 16, fontWeight: "600", color: colors.slate900 },
  itemTextActive: { color: colors.blue600, fontWeight: "800" },
  cancel: { minHeight: MIN_TOUCH, marginTop: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  cancelText: { fontSize: 15, fontWeight: "700", color: colors.slate700 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 12, paddingTop: 12 },
  big: {
    flexGrow: 1,
    flexBasis: "45%",
    minHeight: MAIN_ACTION_HEIGHT + 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.blue100,
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  bigRed: { borderColor: colors.red100, backgroundColor: colors.red100 },
  bigText: { fontSize: 17, fontWeight: "800", color: colors.blue600 },
  bigNote: { fontSize: 13, fontWeight: "700", color: colors.yellow700 },
  bigTextRed: { color: colors.red600 },
});
