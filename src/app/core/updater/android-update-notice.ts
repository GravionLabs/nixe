import { Injectable, effect, inject, untracked } from "@angular/core";
import { HxUpdateService } from "@gravionlabs/helix-app";
import type { HxUpdateState } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";

import { AppActionsService } from "../shell/app-actions.service";
import { AndroidUpdateBackend } from "./android-update";

/**
 * Tells the result of a manual update check on Android, which has no status bar for it (#1627).
 * Only follows `HxUpdateService`; it starts no check.
 */
@Injectable({ providedIn: "root" })
export class AndroidUpdateNotice {
  private readonly messages = inject(HxMessageService);
  private readonly actions = inject(AppActionsService);
  private readonly apk = inject(AndroidUpdateBackend);

  constructor() {
    const updater = inject(HxUpdateService);
    effect(() => {
      const state = updater.state();
      untracked(() => this.show(state));
    });
  }

  private show(state: HxUpdateState): void {
    if (state.status === "available") {
      const version = state.update.version;
      this.messages.add({
        severity: "info",
        summary: $localize`:@@updater.android.available:Nixe ${version}:version: is available`,
        sticky: true,
        action: {
          label: $localize`:@@updater.android.download:Download APK`,
          run: () => void this.actions.run(() => this.apk.install()),
        },
      });
    } else if (state.status === "current") {
      this.actions.showToast($localize`:@@updater.android.current:Nixe is up to date`);
    } else if (state.status === "error") {
      const message = state.message;
      this.actions.showError(
        $localize`:@@updater.android.failed:Check for updates failed: ${message}:message:`,
      );
    }
  }
}
