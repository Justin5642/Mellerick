import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";

// Unsaved note text (18 Dec 2026, second UX review item 4: "auto-save drafts,
// especially on mobile"). A note typed or dictated on the Notes tab lived only
// in screen memory: a phone call, switching to the camera, leaving the job or
// the OS killing the app in the background threw it away. The text is now kept
// on the phone per job (and per box: job note / stage note) until it is added
// or cleared, and put back in the box the next time the tab opens.
//
// Phone-only. Nothing here is synced or queued: the note itself still goes
// through the outbox when the technician taps Add.

export const NOTE_DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 400;

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function noteDraftKey(jobId: string, box: "job" | "stage"): string {
  return `note-draft:v1:${jobId}:${box}`;
}

/** The kept text for `key`, or "" when there is none, it is stale, or unreadable (which also removes it). */
export async function loadNoteDraft(store: KeyValueStore, key: string, now: number): Promise<{ text: string; extra: string | null }> {
  let raw: string | null = null;
  try {
    raw = await store.getItem(key);
  } catch {
    return { text: "", extra: null };
  }
  if (!raw) return { text: "", extra: null };
  try {
    const parsed = JSON.parse(raw) as { text?: unknown; extra?: unknown; savedAt?: unknown };
    if (typeof parsed.text === "string" && typeof parsed.savedAt === "number" && now - parsed.savedAt <= NOTE_DRAFT_MAX_AGE_MS) {
      return { text: parsed.text, extra: typeof parsed.extra === "string" ? parsed.extra : null };
    }
  } catch {
    // unreadable: dropped below
  }
  await store.removeItem(key).catch(() => {});
  return { text: "", extra: null };
}

/** Keeps `text` (blank text removes the draft). Storage errors are swallowed: typing still works. */
export async function saveNoteDraft(store: KeyValueStore, key: string, text: string, extra: string | null, now: number): Promise<void> {
  try {
    if (!text.trim()) await store.removeItem(key);
    else await store.setItem(key, JSON.stringify({ text, extra, savedAt: now }));
  } catch {
    // ignore
  }
}

/**
 * Keeps a text box's contents as a draft. Restores once on open — only into an
 * empty box, so text typed while the draft loads is never replaced — then
 * saves shortly after each change. `extra` is one more string kept alongside
 * (the stage picked for a stage note). Call `clear()` right after the note is
 * added, so a crash in the save delay can't bring back a note already added.
 */
export function useNoteDraft(opts: {
  key: string;
  text: string;
  setText: (text: string) => void;
  extra?: string | null;
  setExtra?: (extra: string) => void;
  enabled?: boolean;
  store?: KeyValueStore;
}) {
  const { key, text, extra = null, enabled = true, store = AsyncStorage } = opts;
  const [loaded, setLoaded] = useState(false);
  const [restored, setRestored] = useState(false);
  const latest = useRef({ text, setText: opts.setText, setExtra: opts.setExtra });
  latest.current = { text, setText: opts.setText, setExtra: opts.setExtra };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoaded(false);
    void loadNoteDraft(store, key, Date.now()).then((d) => {
      if (cancelled) return;
      if (d.text && !latest.current.text) {
        latest.current.setText(d.text);
        if (d.extra) latest.current.setExtra?.(d.extra);
        setRestored(true);
      }
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, key, store]);

  useEffect(() => {
    if (!enabled || !loaded) return;
    const timer = setTimeout(() => void saveNoteDraft(store, key, text, extra, Date.now()), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, loaded, key, text, extra, store]);

  const clear = useCallback(() => {
    setRestored(false);
    void store.removeItem(key).catch(() => {});
  }, [key, store]);

  return { restored, clear };
}
