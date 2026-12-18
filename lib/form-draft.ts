// Unsaved form drafts (18 Dec 2026, second UX review item 4: "auto-save drafts
// where possible"). A long New Job or New Quote form lost everything on a
// stray Back, a closed tab or a crashed browser. The form's state is now kept
// in this browser's localStorage while it is being filled in, offered back the
// next time the form opens, and forgotten once the record is saved or the
// user discards it.
//
// Browser-only and per device on purpose: a draft is never shared, never
// reaches the database, and holds nothing a user couldn't already see on the
// form. Old drafts expire so a half-typed job from last month doesn't come
// back as a surprise.

/** How long a draft is offered back. */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The bit of Storage this needs, so tests can pass a plain object. */
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface Stored<T> {
  v: number;
  savedAt: number;
  data: T;
}

export interface Draft<T> {
  data: T;
  savedAt: number;
}

/**
 * The saved draft for `key`, or null when there is none, it is from another
 * version of the form, it is older than DRAFT_MAX_AGE_MS, or it can't be read.
 * A draft that can't be used is removed, so it isn't tried again.
 */
export function readDraft<T>(storage: DraftStorage | null, key: string, version: number, now: number): Draft<T> | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Stored<T>;
    const usable =
      parsed && typeof parsed === "object" && parsed.v === version && typeof parsed.savedAt === "number" &&
      parsed.savedAt <= now + 60_000 && now - parsed.savedAt <= DRAFT_MAX_AGE_MS && parsed.data != null;
    if (usable) return { data: parsed.data, savedAt: parsed.savedAt };
  } catch {
    // fall through: unreadable
  }
  clearDraft(storage, key);
  return null;
}

/** Saves the draft. Storage full or blocked (private mode) is ignored: the form still works. */
export function writeDraft<T>(storage: DraftStorage | null, key: string, version: number, data: T, now: number): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify({ v: version, savedAt: now, data } satisfies Stored<T>));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: DraftStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // nothing to do
  }
}

/**
 * True when a form's state is the same as a fresh form's — nothing worth
 * keeping. Compared as JSON, so the form's blank state is the reference.
 */
export function sameAsBlank<T>(data: T, blank: T): boolean {
  return JSON.stringify(data) === JSON.stringify(blank);
}

/** "today 2:05 pm", "yesterday 4:10 pm" or "Tue 15 Dec, 9:30 am" — when the draft was last saved. */
export function draftSavedLabel(savedAt: number, now: number, timeZone = "Australia/Melbourne"): string {
  const day = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const time = new Intl.DateTimeFormat("en-AU", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(savedAt).toLowerCase();
  if (day(savedAt) === day(now)) return `today ${time}`;
  if (day(savedAt) === day(now - 24 * 60 * 60 * 1000)) return `yesterday ${time}`;
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone, weekday: "short", day: "numeric", month: "short" }).formatToParts(savedAt);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${part("weekday")} ${part("day")} ${part("month")}`;
  return `${date}, ${time}`;
}
