import { LEGACY_STORAGE_KEY, type StoredSettings } from "./settings-core";

/** Keeps the settings in `localStorage` while there is no settings file to write. */
export function writeLegacy(settings: StoredSettings): void {
  try {
    localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // storage unavailable – settings just aren't persisted
  }
}

/** Drops the `localStorage` entry once the settings file holds the settings. */
export function removeLegacy(): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // ignore
  }
}
