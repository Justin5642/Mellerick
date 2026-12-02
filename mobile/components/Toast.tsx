// A small toast for success and minor errors (UX audit, Dec 2026). Alerts stay
// for real decisions (delete, complete job); "Saved" or "Couldn't refresh" no
// longer needs a tap to dismiss.
//
// `toast.success(...)` / `toast.error(...)` / `toast.info(...)` can be called
// from anywhere (a hook, a repository callback); <ToastHost /> in the root
// layout draws the latest one at the bottom of the screen for a few seconds and
// reads it out to VoiceOver / TalkBack. No native module.

import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

export type ToastKind = "success" | "error" | "info";
export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

type Listener = (t: ToastMessage) => void;
const listeners = new Set<Listener>();
let seq = 0;

function show(kind: ToastKind, text: string) {
  const msg = { id: ++seq, kind, text };
  for (const l of listeners) l(msg);
  return msg;
}

export const toast = {
  success: (text: string) => show("success", text),
  error: (text: string) => show("error", text),
  info: (text: string) => show("info", text),
  /** Test hook. */
  subscribe(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

const TONE: Record<ToastKind, { bg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  success: { bg: "#15803d", icon: "checkmark-circle" },
  error: { bg: "#b91c1c", icon: "alert-circle" },
  info: { bg: "#1e293b", icon: "information-circle" },
};

const SHOW_MS = 3500;

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<ToastMessage | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return toast.subscribe((msg) => {
      setCurrent(msg);
      AccessibilityInfo.announceForAccessibility?.(msg.text);
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }).start();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setCurrent(null));
      }, msg.kind === "error" ? SHOW_MS + 1500 : SHOW_MS);
    });
  }, [opacity]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  if (!current) return null;
  const tone = TONE[current.kind];
  return (
    <Animated.View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + 16, opacity }]}>
      <Pressable
        accessibilityRole="alert"
        accessibilityLabel={current.text}
        accessibilityHint="Tap to dismiss"
        onPress={() => setCurrent(null)}
        style={[styles.toast, { backgroundColor: tone.bg }]}
      >
        <Ionicons name={tone.icon} size={20} color="#fff" />
        <Text style={styles.text} maxFontSizeMultiplier={1.4}>
          {current.text}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 1000, elevation: 10 },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    maxWidth: 520,
    width: "100%",
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  text: { flex: 1, color: "#fff", fontSize: 15, fontWeight: "600" },
});
