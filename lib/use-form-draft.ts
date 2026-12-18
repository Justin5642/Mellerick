"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clearDraft, readDraft, sameAsBlank, writeDraft, type DraftStorage } from "@/lib/form-draft";

// Keeps a form's state as a browser draft while it is filled in — see
// lib/form-draft.ts for why and what is kept. The form owns its state; this
// only reads it back once on open (onRestore) and saves it, half a second
// after the last change. Call `clear()` once the record has saved, and
// `discard()` when the user throws the draft away (then reset the form).

const SAVE_DELAY_MS = 500;

function browserStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function useFormDraft<T>(opts: {
  key: string;
  version: number;
  value: T;
  blank: T;
  onRestore: (data: T) => void;
  /** False to neither restore nor save (e.g. the form was opened for a different customer). */
  enabled?: boolean;
}) {
  const { key, version, value, blank, enabled = true } = opts;
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const stopped = useRef(false);
  const onRestore = useRef(opts.onRestore);
  onRestore.current = opts.onRestore;
  const blankJson = JSON.stringify(blank);

  useEffect(() => {
    if (!enabled) return;
    const draft = readDraft<T>(browserStorage(), key, version, Date.now());
    if (draft && !sameAsBlank(draft.data, JSON.parse(blankJson) as T)) {
      onRestore.current(draft.data);
      setRestoredAt(draft.savedAt);
    }
    setReady(true);
  }, [enabled, key, version, blankJson]);

  useEffect(() => {
    if (!enabled || !ready || stopped.current) return;
    const timer = setTimeout(() => {
      if (stopped.current) return;
      const storage = browserStorage();
      if (sameAsBlank(value, JSON.parse(blankJson) as T)) clearDraft(storage, key);
      else writeDraft(storage, key, version, value, Date.now());
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, ready, key, version, value, blankJson]);

  /** The record saved: forget the draft and stop saving. */
  const clear = useCallback(() => {
    stopped.current = true;
    clearDraft(browserStorage(), key);
    setRestoredAt(null);
  }, [key]);

  /** The user threw the draft away: forget it, keep saving what they type next. */
  const discard = useCallback(() => {
    clearDraft(browserStorage(), key);
    setRestoredAt(null);
  }, [key]);

  return { restoredAt, clear, discard };
}
