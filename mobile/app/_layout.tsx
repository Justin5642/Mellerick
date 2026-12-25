import "../global.css";
// Registers the background location task. Imported for its SIDE EFFECT and kept
// at the very top on purpose: the OS can relaunch the app directly into that
// task with no UI, and a delivery that arrives before defineTask has run is
// dropped — the readings are simply gone, which is the silent data loss this
// whole feature exists to stop.
import "../lib/backgroundClockTask";
import { initMonitoring, wrapRoot } from "../lib/monitoring";
import { useEffect } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  ActivityIndicator,
  View,
  StyleSheet,
  Platform,
  StatusBar as RNStatusBar,
  TouchableOpacity,
  Text,
} from "react-native";
import { AuthProvider, useAuth } from "../lib/auth-context";
import { useSignOut } from "../lib/useSignOut";
import { usePushRegistration } from "../lib/push/usePushRegistration";
import { useNotificationTaps } from "../lib/push/notificationTaps";
import { usePendingPhotoRecovery } from "../lib/pendingPhotoRecovery";
import { LocationTrackingProvider } from "../lib/location-tracking";
import { DataProvider } from "../lib/data/DataProvider";
import { PowerSyncProvider } from "../lib/data/PowerSyncProvider";
import { SyncStatusPill } from "../design/components/SyncStatusPill";
import { ScreenError } from "../design/components/ScreenError";
import { HelpHeaderButton } from "../components/HelpHeaderButton";
import { ScreenBackButton } from "../components/ScreenBackButton";
import { colors } from "../lib/theme";
import { ToastHost } from "../components/Toast";

// Floating, app-wide sync indicator: invisible when synced, "Syncing N…" while
// writes are in flight, and a tappable "N not synced · Retry" when writes have
// terminally failed — so a dead-lettered offline write is never invisible.
// box-none lets touches pass through everywhere except the pill itself.
function SyncStatusOverlay() {
  const top = (Platform.OS === "android" ? RNStatusBar.currentHeight ?? 24 : 50) + 6;
  return (
    <View pointerEvents="box-none" style={[styles.syncOverlay, { top }]}>
      <SyncStatusPill />
    </View>
  );
}

function RootNavigation() {
  const { session, profile, loading, profileError, reloadProfile } = useAuth();
  // Warns about unsynced work and clears it on a confirmed sign-out.
  const signOut = useSignOut();
  // Register for push once signed in (best-effort; no-op without a device /
  // permission / credentials / the device_tokens table — never blocks the UI).
  usePushRegistration();
  useNotificationTaps();
  usePendingPhotoRecovery();
  const role = profile?.role;
  const isTech = role === "technician";
  const isOffice = role === "office" || role === "admin";
  const isAdmin = role === "admin";
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const inAuthGroup = segments[0] === "login";
    if (!session && !inAuthGroup) {
      router.replace("/login");
    } else if (session && inAuthGroup) {
      // Role-aware landing: office/admin start on the Schedule (the most-used
      // screen — Justin, 15 Nov 2026), techs on My Jobs.
      router.replace(isOffice ? "/schedule" : "/");
    }
  }, [session, loading, isOffice, segments]);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.blue600} />
      </View>
    );
  }

  // BEFORE the no-role branch, and that ordering is the whole point. A profile
  // read that FAILED and an account that genuinely has no role are the same
  // state downstream — `profile` is null either way — so without this the app
  // told a technician "Your account has no access role yet. Please contact your
  // administrator." because one request broke. They ring the office about
  // permissions instead of pulling to retry, and the office has nothing to fix.
  if (session && profileError) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 64 }}>
        <ScreenError error={profileError} onRetry={reloadProfile} />
        <TouchableOpacity
          onPress={signOut}
          style={{ alignSelf: "center", marginTop: 8, paddingHorizontal: 20, paddingVertical: 10 }}
        >
          <Text style={{ color: colors.slate500, fontWeight: "600" }}>Sign out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // staff.tsx exposes an "Active" toggle that, until now, only hid a technician
  // from pickers — it never actually blocked sign-in. This is what makes it a
  // real lockout: a deactivated account still authenticates against Supabase
  // (the password is unchanged) but is stopped here before any protected route
  // mounts.
  if (session && profile && !profile.is_active) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg, padding: 32, gap: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.slate900, textAlign: "center" }}>Account deactivated</Text>
        <Text style={{ fontSize: 13, color: colors.slate500, textAlign: "center" }}>
          Your account has been deactivated. Contact your office administrator if you believe this is a mistake.
        </Text>
        <TouchableOpacity onPress={signOut} style={{ marginTop: 8, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.blue600 }}>
          <Text style={{ color: "#fff", fontWeight: "600" }}>Sign out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Fail-closed: signed in but no recognizable role → no group is registered, so
  // show a safe error state instead of a blank shell (never guess a role).
  if (session && !isTech && !isOffice) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg, padding: 32, gap: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.slate900, textAlign: "center" }}>No role assigned</Text>
        <Text style={{ fontSize: 13, color: colors.slate500, textAlign: "center" }}>
          Your account has no access role yet. Please contact your administrator.
        </Text>
        <TouchableOpacity onPress={signOut} style={{ marginTop: 8, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.blue600 }}>
          <Text style={{ color: "#fff", fontWeight: "600" }}>Sign out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Route groups are REGISTERED per role via Stack.Protected — a forbidden route
  // is not mounted or navigable for the wrong role (RLS is the backstop).
  return (
    // headerLeft: every screen that shows the native header gets a visible
    // "‹ Back" (components/ScreenBackButton) — it pops when it can, else goes
    // home for the role, so a screen opened from a notification, a deep link or
    // after a role re-gate is never a dead end (27 Nov 2026; lib/backTarget.ts).
    <Stack screenOptions={{ headerShown: false, headerLeft: () => <ScreenBackButton /> }}>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="login" />
      </Stack.Protected>

      <Stack.Protected guard={!!session && isTech}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>

      <Stack.Protected guard={!!session && isOffice}>
        <Stack.Screen name="(office)" />
        <Stack.Screen name="customers" options={{ headerShown: true }} />
        <Stack.Screen name="customers/[id]" options={{ headerShown: true }} />
        <Stack.Screen name="quotes" options={{ headerShown: true }} />
        <Stack.Screen name="quotes/[id]" options={{ headerShown: true }} />
        <Stack.Screen name="invoices" options={{ headerShown: true }} />
        <Stack.Screen name="invoices/new" options={{ headerShown: true }} />
        <Stack.Screen name="invoices/[id]" options={{ headerShown: true }} />
        <Stack.Screen name="invoices/[id]/edit" options={{ headerShown: true }} />
        <Stack.Screen name="invoices/[id]/send" options={{ headerShown: true }} />
        <Stack.Screen name="quotes/new" options={{ headerShown: true }} />
        <Stack.Screen name="quotes/[id]/edit" options={{ headerShown: true }} />
        <Stack.Screen name="quotes/[id]/send" options={{ headerShown: true }} />
        <Stack.Screen name="pricing" options={{ headerShown: true }} />
        <Stack.Screen name="inventory" options={{ headerShown: true }} />
        <Stack.Screen name="fleet" options={{ headerShown: true }} />
        <Stack.Screen name="fleet/[id]" options={{ headerShown: true }} />
        <Stack.Screen name="fleet/hire-rates" options={{ headerShown: true, title: "Hire rates" }} />
        <Stack.Screen name="reports" options={{ headerShown: true }} />
        <Stack.Screen name="jobs/new" options={{ headerShown: true }} />
        <Stack.Screen name="backflow/list" options={{ headerShown: true }} />
        {/* Q13: an admin who also does field work reaches their assigned jobs
            here (linked from the More hub); renders the shared My Jobs list. */}
        <Stack.Screen name="my-jobs" options={{ headerShown: true, title: "My Jobs" }} />
        <Stack.Screen name="job/[id]/billing" options={{ headerShown: true }} />
      </Stack.Protected>

      <Stack.Protected guard={!!session && isAdmin}>
        <Stack.Screen name="staff" options={{ headerShown: true }} />
        <Stack.Screen name="settings" options={{ headerShown: true }} />
        <Stack.Screen name="job/[id]/costing" options={{ headerShown: true }} />
      </Stack.Protected>

      {/* Shared across roles (reached from tech tabs and office Jobs/Dashboard). */}
      <Stack.Screen name="job/[id]" options={{ headerShown: true, title: "Job Details", headerRight: () => <HelpHeaderButton /> }} />
      {/* Extra work (0144, draft): the crew's step-by-step flow. */}
      <Stack.Screen name="job/[id]/extra-work" options={{ headerShown: true, title: "Extra work", headerRight: () => <HelpHeaderButton /> }} />
      {/* The driver's run sheet (their cartage bookings today) — technicians and office alike. */}
      <Stack.Screen name="run/today" options={{ headerShown: true, title: "Today's run", headerRight: () => <HelpHeaderButton /> }} />
      {/* Help: how-to topics (offline) and "Ask" (online) — every role. */}
      <Stack.Screen name="help" options={{ headerShown: true, title: "Help" }} />
      {/* Backflow detail / register / log-test are reached from the technician
          Backflow tab AND the office backflow list. They used to fall through to
          `headerShown: false` above and draw their own "Back" row inside a
          SafeAreaView that (like job/[id]) leaves out the top edge because it
          expects a native header, so the back control sat under the status bar
          / notch. The native header owns the top inset and the back button now.
          test/screens/header-safe-area.test.ts keeps that pairing true. */}
      <Stack.Screen name="backflow/[id]" options={{ headerShown: true, title: "Backflow Device" }} />
      <Stack.Screen name="backflow/new" options={{ headerShown: true, title: "Register Device" }} />
      <Stack.Screen name="backflow/report" options={{ headerShown: true, title: "Log Test Report" }} />
      <Stack.Screen name="backflow-test/[id]" options={{ headerShown: true, title: "Log Backflow Test" }} />
    </Stack>
  );
}

// Crash reporting (Sentry). Initialised at module scope, before any component
// renders, so a crash during the first render is caught too. A no-op unless
// EXPO_PUBLIC_SENTRY_DSN was set at build time — see lib/monitoring.
initMonitoring();

function RootLayout() {
  // GestureHandlerRootView: react-native-gesture-handler (already a linked
  // dependency) needs it at the root for the office schedule grid's
  // long-press-and-drag. It renders a plain flex:1 View otherwise.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AuthProvider>
        <DataProvider>
          <PowerSyncProvider>
            <LocationTrackingProvider>
              <StatusBar style="dark" />
              <RootNavigation />
              <SyncStatusOverlay />
              <ToastHost />
            </LocationTrackingProvider>
          </PowerSyncProvider>
        </DataProvider>
      </AuthProvider>
    </GestureHandlerRootView>
  );
}

// Sentry.wrap when monitoring started (error boundary + native crash context);
// the plain component otherwise.
export default wrapRoot(RootLayout);

const styles = StyleSheet.create({
  syncOverlay: { position: "absolute", left: 0, right: 0, alignItems: "center", zIndex: 1000 },
});
