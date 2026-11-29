import { describe, it, expect, vi } from "vitest";
import { sendPushToUser } from "@/lib/push";

// lib/push.ts: the web server's push — the user's device_tokens (service role),
// Expo's API, dead tokens pruned. No secret involved.
function fakeAdmin(tokens: string[]) {
  const deleted: string[][] = [];
  const admin = {
    from: (table: string) => {
      expect(table).toBe("device_tokens");
      return {
        select: () => ({ eq: async (_c: string, v: string) => ({ data: v === "u1" ? tokens.map((token) => ({ token })) : [], error: null }) }),
        delete: () => ({ in: async (_c: string, v: string[]) => (deleted.push(v), { error: null }) }),
      };
    },
  };
  return { admin, deleted };
}

describe("sendPushToUser", () => {
  it("sends to the user's tokens and prunes the ones Expo says are gone", async () => {
    const { admin, deleted } = fakeAdmin(["ExponentPushToken[a]", "ExponentPushToken[b]"]);
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] }),
    })) as unknown as typeof fetch;
    const result = await sendPushToUser(admin as never, "u1", { title: "T", body: "B", data: { type: "x" } }, fetchFn);
    expect(result.sent).toBe(1);
    expect(deleted).toEqual([["ExponentPushToken[b]"]]);
  });

  it("does nothing for a user with no phone", async () => {
    const { admin } = fakeAdmin([]);
    const fetchFn = vi.fn() as unknown as typeof fetch;
    const result = await sendPushToUser(admin as never, "u2", { title: "T", body: "B" }, fetchFn);
    expect(result.sent).toBe(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
