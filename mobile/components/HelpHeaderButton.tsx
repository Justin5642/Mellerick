import { Pressable, Text } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { colors, MIN_TOUCH } from "../lib/theme";

/** "? Help" at the top-right of the job screen and the run sheet — opens the Help screen. */
export function HelpHeaderButton() {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push("/help")}
      hitSlop={8}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: MIN_TOUCH, paddingHorizontal: 4 }}
      accessibilityRole="button"
      accessibilityLabel="Help — how do I…"
    >
      <Ionicons name="help-circle-outline" size={22} color={colors.blue600} />
      <Text style={{ fontSize: 15, fontWeight: "700", color: colors.blue600 }}>Help</Text>
    </Pressable>
  );
}
