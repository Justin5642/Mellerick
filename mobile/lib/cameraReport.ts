import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { businessTodayKey } from "./scheduleDisplay";
import { CAMERA_REPORT_FOLDER, hasCameraReportOn } from "./finishChecks";

// Has the camera inspection report gone up today? (Justin's notebook, 8 Dec
// 2026 — rules in ./finishChecks.ts.) An upload from this phone is remembered
// here for the day, so the check works straight after it even with patchy
// signal; otherwise the job's Camera Inspections folder is read online.
// null = couldn't tell (offline, nothing remembered). No money.

const KEY = "cameraReportDay:";

/** After a successful upload into Camera Inspections. */
export async function rememberCameraReport(jobId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY + jobId, businessTodayKey());
  } catch {
    /* the online read still finds it */
  }
}

export async function cameraReportToday(jobId: string): Promise<boolean | null> {
  const today = businessTodayKey();
  try {
    if ((await AsyncStorage.getItem(KEY + jobId)) === today) return true;
  } catch {
    /* fall through to the online read */
  }
  try {
    const { data, error } = await supabase
      .from("job_documents")
      .select("folder, created_at")
      .eq("job_id", jobId)
      .eq("folder", CAMERA_REPORT_FOLDER)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return null;
    return hasCameraReportOn((data ?? []) as { folder: string | null; created_at: string }[], today);
  } catch {
    return null;
  }
}

/** The sentence when the report can't be confirmed. */
export function cameraReportBlock(known: boolean | null, cameraStageNames: readonly string[]): string | null {
  if (cameraStageNames.length === 0 || known === true) return null;
  if (known === null) {
    return "Couldn't check for the camera inspection report — it needs signal. Upload it to Documents → Camera Inspections, then finish.";
  }
  return `${cameraStageNames.join(", ")}: upload the camera inspection report first — Documents → Camera Inspections. Then finish.`;
}
