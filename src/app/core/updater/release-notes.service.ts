import { Injectable, inject, signal } from "@angular/core";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";

import { backend } from "../file/backend";
import type { ReleaseNote } from "../file/backend-app";
import { SettingsService } from "../settings/settings.service";
import { isNewerVersion, isVersion } from "./release-version";

/** What the release notes dialog shows. */
export type ReleaseNotesView =
  | { status: "loading" }
  | { status: "loaded"; notes: ReleaseNote[] }
  | { status: "failed" };

/**
 * *What's new* (#1990): tells once after an update that the app was updated, and holds the release
 * notes dialog. It reaches GitHub only through `show()`.
 */
@Injectable({ providedIn: "root" })
export class ReleaseNotesService {
  private readonly settings = inject(SettingsService);
  private readonly messages = inject(HxMessageService);
  private readonly updater = inject(HxUpdateService);

  /** Null while the dialog is closed. */
  readonly view = signal<ReleaseNotesView | null>(null);
  /** Counts the openings and closings, so a late answer changes nothing. */
  private generation = 0;

  /**
   * Stores the running version and, when it is newer than the one stored before, shows the notice.
   * Nothing is stored before it on a first install, which shows nothing.
   */
  announce(): void {
    const version = this.updater.version;
    const seen = this.settings.lastSeenVersion();
    if (!isVersion(version) || seen === version) return;
    this.settings.lastSeenVersion.set(version);
    if (!isNewerVersion(version, seen)) return;
    this.messages.add({
      severity: "info",
      summary: $localize`:@@releaseNotes.updated:Nixe was updated to ${version}:version:`,
      sticky: true,
      action: {
        label: $localize`:@@releaseNotes.whatsNew:What's new (from GitHub)`,
        run: () => void this.show(seen),
      },
    });
  }

  /** Opens the notes of the versions newer than `since`, without one of the recent versions. */
  async show(since: string | null = null): Promise<void> {
    const generation = ++this.generation;
    this.view.set({ status: "loading" });
    let view: ReleaseNotesView;
    try {
      view = { status: "loaded", notes: await backend.releaseNotes(since) };
    } catch (err) {
      console.warn("release notes not read", err);
      view = { status: "failed" };
    }
    if (generation === this.generation) this.view.set(view);
  }

  close(): void {
    this.generation++;
    this.view.set(null);
  }
}
