import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useAuth } from "./auth-context";
import { saveDraft, takeCameraIntent } from "./photoDraft";

// Android can kill the app while the camera is open (low memory, or a big
// camera app). The photo then comes back to a FRESH start of the app, where
// nothing is waiting for it, and it was lost (14 Dec 2026). On start-up this
// asks expo-image-picker for a result that came back that way, keeps it as the
// job's unsaved photo (lib/photoDraft.ts) and opens that job's Photos tab,
// where the stamp preview reopens for its Use Photo. iOS never restarts the
// app for the camera, so it does nothing there.
export function usePendingPhotoRecovery(): void {
  const { session, loading } = useAuth();
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (Platform.OS !== "android" || done.current || loading || !session) return;
    done.current = true;
    void (async () => {
      try {
        const result = await ImagePicker.getPendingResultAsync();
        const intent = await takeCameraIntent();
        if (!result || !("assets" in result) || result.canceled || !result.assets?.length || !intent) return;
        await saveDraft(intent.jobId, result.assets[0].uri, { capturedAt: new Date(), coords: null, photoType: intent.photoType });
        router.push(`/job/${intent.jobId}?tab=photos` as never);
      } catch {
        // Nothing to recover, or it couldn't be read — nothing more to do.
      }
    })();
  }, [session, loading, router]);
}
