// The m³ quick-pick buttons on the truck-load form (UX audit, Dec 2026): the
// common truck body volumes, one tap instead of typing. The custom box stays.

export const M3_PRESETS = [4, 6, 8, 10] as const;

/** Is the typed quantity this preset? ("8", "8.0" and "8,0" all are.) */
export function presetActive(quantity: string, preset: number): boolean {
  const n = Number(quantity.trim().replace(",", "."));
  return quantity.trim() !== "" && Number.isFinite(n) && n === preset;
}
