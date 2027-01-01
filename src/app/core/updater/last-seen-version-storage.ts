import type { WritableSignal } from "@angular/core";
import type { HxStorageBackend } from "@gravionlabs/helix-app";

/**
 * The storage of the release notes of helix on the setting `lastSeenVersion`, so the version an
 * installation has seen keeps counting. The setting is persisted by `SettingsService`.
 */
export function lastSeenVersionStorage(lastSeen: WritableSignal<string>): HxStorageBackend {
  return {
    read: () => Promise.resolve({ state: "ok", value: { seenVersion: lastSeen() } }),
    write: (_key, { seenVersion }) => {
      if (typeof seenVersion === "string") lastSeen.set(seenVersion);
      return Promise.resolve();
    },
  };
}
