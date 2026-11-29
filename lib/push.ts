// Sending a push from the web server (29 Nov 2026, the clock-out backstop).
//
// The same dispatch the send-push edge function does (supabase/functions/
// send-push/pushSender.ts — pure, shared), without the hop through it: read the
// user's device_tokens with the service role, post to Expo's push API, prune
// tokens Expo says are gone. Expo's API takes no key here (the edge function
// sends without one too), so this needs no new secret.
//
// SERVICE ROLE — only call after the caller is authorized (a cron secret).
// Never put money or amounts in a notification.

import type { createAdminClient } from "./supabase/admin";
import { sendExpoPush, type PushNotification, type SendResult } from "../supabase/functions/send-push/pushSender";

type Admin = ReturnType<typeof createAdminClient>;

export async function sendPushToUser(admin: Admin, userId: string, notification: PushNotification, fetchFn: typeof fetch = fetch): Promise<SendResult> {
  const { data, error } = await admin.from("device_tokens").select("token").eq("user_id", userId);
  if (error) throw new Error(`device_tokens: ${error.message}`);
  const tokens = ((data ?? []) as { token: string }[]).map((r) => r.token);
  const result = await sendExpoPush(fetchFn, tokens, notification);
  if (result.invalidTokens.length > 0) {
    const { error: pruneError } = await admin.from("device_tokens").delete().in("token", result.invalidTokens);
    if (pruneError) console.error("push: pruning dead tokens failed:", pruneError.message);
  }
  return result;
}
