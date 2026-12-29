import { Injectable, inject } from "@angular/core";
import type { HxUpdateBackend, HxUpdateInfo } from "@gravionlabs/helix-app";
import { defaultUpdateBackend } from "@gravionlabs/helix-tauri";

import { OpenerService } from "../dialog/opener.service";
import { detectAppOs } from "../appearance/app-os";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";

/**
 * The updater of the Android app (#1627): it finds a newer release and links to its APK, which the
 * user installs; it installs nothing itself. It reaches the network only through `check()`.
 */
@Injectable({ providedIn: "root" })
export class AndroidUpdateBackend implements HxUpdateBackend {
  private readonly opener = inject(OpenerService);
  private apk: string | null = null;

  async check(): Promise<HxUpdateInfo | null> {
    const release = await backend.androidReleaseCheck().catch((error: unknown) => {
      // `HxUpdateService` shows the message of an `Error` only.
      throw new Error(commandErrorMessage(error));
    });
    this.apk = release?.url ?? null;
    return release ? { version: release.version, notes: null, date: null } : null;
  }

  /** Opens the link to the APK of the release found last, in the browser. */
  async install(): Promise<void> {
    if (this.apk) await this.opener.openUrl(this.apk);
  }

  async relaunch(): Promise<void> {}
}

/** The backend of `HxUpdateService`: the release check on Android, else the one of the Tauri updater. */
export function updateBackend(): HxUpdateBackend {
  return detectAppOs() === "android" ? inject(AndroidUpdateBackend) : defaultUpdateBackend();
}
