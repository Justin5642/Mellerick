import { supabase } from "./supabase";
import { fetchWithTimeout } from "./fetchWithTimeout";
import type { ReportRead } from "./backflowReport";

// Read a photo of a signed backflow test report into the form (online only):
// POST /api/backflow/reports/read, the same reader the website uses. Nothing is
// saved by a read. Without signal the tester fills the form by hand and can
// tap Read photo again later; the save itself goes through the outbox.

export const READ_NEEDS_SIGNAL =
  "Reading the photo needs signal. Fill the details in by hand, or tap Read photo again when you have signal.";
const READ_FAILED = "The photo couldn't be read just now. Fill the details in by hand.";

export async function readReportPhoto(uri: string): Promise<ReportRead> {
  const base = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (!base) throw new Error(READ_FAILED);
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Your session has expired. Sign out and back in, then try again.");
  const body = new FormData();
  body.append("file", { uri, name: "report.jpg", type: "image/jpeg" } as unknown as Blob);
  let res: Response;
  try {
    // The reader thinks before it answers; give it the route's full time.
    res = await fetchWithTimeout(`${base}/api/backflow/reports/read`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body }, 125_000);
  } catch {
    throw new Error(READ_NEEDS_SIGNAL);
  }
  const json = (await res.json().catch(() => ({}))) as { read?: ReportRead; error?: string };
  if (!res.ok || !json.read) throw new Error(typeof json.error === "string" ? json.error : READ_FAILED);
  return json.read;
}
