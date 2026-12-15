import { useCallback, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert, Linking } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../../lib/supabase";
import { colors } from "../../lib/theme";
import { ScreenError } from "../../design/components/ScreenError";
import { RoleGate } from "../../design/guards/RoleGate";
import { useBackflow } from "../../lib/data/hooks/useBackflow";
import {
  getBackflowDeviceWithTests,
  type BackflowDeviceDetail,
  type BackflowTestSummary,
} from "../../lib/data/reads/backflow";
import {
  computeNextDueDate,
  getDueStatus,
  getDeviceTypeLabel,
  getWaterAuthorityLabel,
  DUE_STATUS_LABELS,
  DUE_STATUS_COLORS,
} from "../../lib/backflow";
import { userMessage, QUEUED_MESSAGE } from "../../lib/userMessage";
import { toast } from "../../components/Toast";

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL;

export default function BackflowDeviceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [device, setDevice] = useState<BackflowDeviceDetail | null>(null);
  const [tests, setTests] = useState<BackflowTestSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const backflow = useBackflow();
  const [removing, setRemoving] = useState(false);

  // setLoading(false) lives in `finally` for a specific reason: it used to be the
  // last statement of the happy path, so a thrown read never reached it and the
  // screen sat on its spinner forever. A device this screen can't read is also
  // the one a tester is standing in front of, so the failure has to say so.
  const load = useCallback(async () => {
    try {
      setError(null);
      // Local-first (lib/data/reads/backflow): the tester standing at this
      // device is often in a plant room with no signal, and every column here
      // is in the money-free backflow streams every role syncs.
      const { device: d, tests: t } = await getBackflowDeviceWithTests(id);
      setDevice(d);
      setTests(t);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  async function viewCertificate(testId: string) {
    if (!API_BASE_URL) {
      Alert.alert("Not configured", "App isn't configured to reach the office server.");
      return;
    }
    setOpeningId(testId);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      const res = await fetch(`${API_BASE_URL}/api/backflow/tests/${testId}/certificate?json=1`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Failed to open certificate");
      await Linking.openURL(data.signedUrl);
    } catch (e: any) {
      Alert.alert("Error", e?.message ?? "Failed to open certificate");
    } finally {
      setOpeningId(null);
    }
  }

  // Office/admin: take the device off the register (the web's "Delete" on a
  // device). Deactivated, not deleted — its test history is kept — through
  // the outbox, so it works offline and syncs like any register write.
  function confirmRemove() {
    if (!device || removing) return;
    const customerName = device.customers?.name ?? device.address_line1 ?? "this device";
    Alert.alert(
      "Delete device",
      `Delete this backflow device for ${customerName}? Its test history is kept, but it will no longer appear in the active devices list.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            if (!backflow.ready) {
              Alert.alert("Not ready yet", "The app is still starting up. Try again in a moment.");
              return;
            }
            setRemoving(true);
            try {
              const { synced } = await backflow.deactivateDevice(device.id);
              if (!synced) toast.success(QUEUED_MESSAGE);
              if (router.canGoBack()) router.back();
              else router.replace("/backflow/list");
            } catch (e) {
              toast.error(`Couldn't delete the device: ${userMessage(e, "Please try again.")}`);
            } finally {
              setRemoving(false);
            }
          },
        },
      ]
    );
  }

  function formatDate(d: string | Date) {
    return new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center} edges={["bottom", "left", "right"]}>
        <ActivityIndicator size="large" color={colors.blue600} />
      </SafeAreaView>
    );
  }
  // Ordered BEFORE the not-found branch, so a read that broke is never reported
  // as a device that doesn't exist — the two need different actions from the
  // tester, and only one of them is worth driving back to the office over.
  if (error) {
    return (
      <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
        <ScreenError error={error} onRetry={() => { setLoading(true); void load(); }} />
      </SafeAreaView>
    );
  }
  // Previously this fell into the spinner branch above and stayed there.
  if (!device) {
    return (
      <SafeAreaView style={styles.center} edges={["bottom", "left", "right"]}>
        <Text style={styles.emptyText}>Device not found.</Text>
      </SafeAreaView>
    );
  }

  const lastPass = tests.find((t) => t.result === "pass");
  const nextDueDate = computeNextDueDate(lastPass?.test_date, Number(device.test_frequency_months));
  const status = getDueStatus(nextDueDate);
  const sc = DUE_STATUS_COLORS[status];
  // The device's own street address (0136, a draft until applied) wins; else its site's.
  const ownAddress = [device.address_line1, device.suburb, device.postcode].filter(Boolean).join(", ");
  const address =
    ownAddress ||
    (device.sites
      ? [device.sites.address_line1, device.sites.suburb, device.sites.state, device.sites.postcode].filter(Boolean).join(", ")
      : null);

  return (
    <SafeAreaView style={styles.container} edges={["bottom", "left", "right"]}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {device.customers?.name ?? device.address_line1 ?? "Unknown customer"}
        </Text>
        <View style={[styles.badge, { backgroundColor: sc.bg }]}>
          <Text style={[styles.badgeText, { color: sc.text }]}>{DUE_STATUS_LABELS[status]}</Text>
        </View>
      </View>
      {address && <Text style={styles.subtitle}>{address}</Text>}
      <Text style={styles.subtitle}>{getWaterAuthorityLabel(device.water_authority)}</Text>

      <TouchableOpacity accessibilityRole="button" style={styles.logButton} onPress={() => router.push(`/backflow/report?device=${device.id}`)}>
        <Ionicons name="camera" size={18} color="#fff" />
        <Text style={styles.logButtonText}>Log test from report photo</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={() => router.push(`/backflow-test/${device.id}`)} style={{ alignSelf: "center", minHeight: 44, justifyContent: "center" }}>
        <Text style={{ color: colors.blue600, fontWeight: "600", fontSize: 14 }}>Enter by hand instead</Text>
      </TouchableOpacity>

      <ScrollView style={styles.content} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Device Details</Text>
          <View style={styles.detailGrid}>
            <DetailItem label="Device Type" value={getDeviceTypeLabel(device.device_type)} />
            <DetailItem label="Make / Model" value={[device.make, device.model].filter(Boolean).join(" / ") || "—"} />
            <DetailItem label="Serial No." value={device.serial_number ?? "—"} />
            <DetailItem label="Size" value={device.size_mm ? `${device.size_mm} mm` : "—"} />
            <DetailItem label="Location" value={device.location_description ?? "—"} />
            <DetailItem label="Test Frequency" value={`Every ${device.test_frequency_months} months`} />
            <DetailItem label="Next Due" value={nextDueDate ? formatDate(nextDueDate) : "—"} />
            <DetailItem label="Water Meter No." value={device.water_meter_number ?? "—"} />
          </View>
        </View>

        <RoleGate roles={["office", "admin"]}>
          <TouchableOpacity style={styles.removeBtn} onPress={confirmRemove} disabled={removing} accessibilityLabel="Delete this device">
            <Ionicons name="trash-outline" size={15} color={colors.red600} />
            <Text style={styles.removeText}>{removing ? "Deleting…" : "Delete device"}</Text>
          </TouchableOpacity>
        </RoleGate>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Test History</Text>
          {tests.length === 0 && <Text style={styles.emptyText}>No tests logged yet</Text>}
          {tests.map((t) => (
            <View key={t.id} style={styles.testRow}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={styles.testRowTitle}>
                  <Ionicons
                    name={t.result === "pass" ? "checkmark-circle" : "close-circle"}
                    size={15}
                    color={t.result === "pass" ? colors.green600 : colors.red600}
                  />
                  <Text style={styles.testDate} numberOfLines={1}>
                    {formatDate(t.test_date)} — {String(t.test_type).replace(/_/g, " ")}
                  </Text>
                </View>
                <Text style={styles.testMeta}>
                  Tested by {t.tester_name}
                  {t.profiles?.full_name ? ` (${t.profiles.full_name})` : ""}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                {t.submitted_to_water_authority_at ? (
                  <Text style={styles.submittedText}>Submitted to {getWaterAuthorityLabel(device.water_authority)}</Text>
                ) : (
                  <Text style={styles.notSubmittedText}>Not yet submitted</Text>
                )}
                {t.certificate_storage_path && (
                  <TouchableOpacity onPress={() => viewCertificate(t.id)} disabled={openingId === t.id} style={styles.pdfLink}>
                    <Ionicons name="document-text-outline" size={12} color={colors.blue600} />
                    <Text style={styles.pdfLinkText}>{openingId === t.id ? "Opening..." : "View PDF"}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailItem}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 8,
  },
  title: { fontSize: 17, fontWeight: "700", color: colors.slate900, flex: 1 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: "600" },
  subtitle: { fontSize: 13, color: colors.slate500, paddingHorizontal: 16, marginTop: 2 },
  logButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.blue600,
    borderRadius: 10,
    paddingVertical: 12,
    marginHorizontal: 16,
    marginTop: 14,
  },
  logButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },
  content: { flex: 1, marginTop: 16 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 14,
  },
  cardTitle: { fontSize: 14, fontWeight: "700", color: colors.slate700, marginBottom: 10 },
  detailGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  detailItem: { width: "45%" },
  detailLabel: { fontSize: 10, fontWeight: "700", color: colors.slate400, textTransform: "uppercase" },
  detailValue: { fontSize: 13, color: colors.slate900, marginTop: 2 },
  emptyText: { fontSize: 13, color: colors.slate400 },
  testRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: 10,
  },
  testRowTitle: { flexDirection: "row", alignItems: "center", gap: 6 },
  testDate: { fontSize: 13, fontWeight: "600", color: colors.slate900, flexShrink: 1 },
  testMeta: { fontSize: 11, color: colors.slate500, marginTop: 2 },
  submittedText: { fontSize: 11, color: colors.green600, textAlign: "right" },
  notSubmittedText: { fontSize: 11, color: "#d97706", textAlign: "right" },
  pdfLink: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 4 },
  pdfLinkText: { fontSize: 11, color: colors.blue600, fontWeight: "600" },
  removeBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginHorizontal: 16, marginBottom: 14, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  removeText: { fontSize: 13, fontWeight: "600", color: colors.red600 },
});
