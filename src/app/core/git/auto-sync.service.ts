import { DOCUMENT } from "@angular/common";
import { Injectable, effect, inject, untracked } from "@angular/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { isMobileOs } from "../appearance/appearance-core";
import { SettingsService } from "../settings/settings.service";
import { CloseCoordinatorService } from "../shell/close-coordinator.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { AUTO_SYNC_IDLE_MS, AutoSyncScheduler } from "./auto-sync";
import { GitService } from "./git.service";

/** Longest the app waits for the sync on quit before it closes anyway. */
const QUIT_TIMEOUT_MS = 15_000;

/**
 * Runs `GitService.sync` on an interval and on focus, when the editor is idle; and on quit.
 * iOS and Android have no focus change and no close request: there the opening of a vault and the visibility
 * of the document take their place (#1250).
 */
@Injectable({ providedIn: "root" })
export class AutoSyncService {
  private readonly git = inject(GitService);
  private readonly settings = inject(SettingsService);
  private readonly document = inject(DOCUMENT);
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly mobileOs = isMobileOs();
  private readonly scheduler = new AutoSyncScheduler(
    // On a phone a sync of the background may still run when the app opens again, cut off: the
    // request of that open must not be dropped.
    () => (this.mobileOs ? this.syncNext() : this.git.sync({ auto: true })),
    AUTO_SYNC_IDLE_MS,
  );
  /** The one sync that waits for the running one. */
  private waiting: Promise<void> | null = null;

  constructor() {
    effect(() => {
      const on = this.settings.autoSync() && this.git.available();
      const minutes = this.settings.autoSyncMinutes();
      if (on) this.scheduler.start(minutes * 60_000);
      else this.scheduler.stop();
    });
    for (const type of ["keydown", "input", "pointerdown"]) {
      this.document.addEventListener(type, () => this.scheduler.activity(), true);
    }
    // After the effect above: the scheduler ignores a request before it is started.
    if (this.mobileOs) this.listenMobile();
    inject(CloseCoordinatorService).registerLast(() => this.onQuit());
  }

  private listenMobile(): void {
    let opened: string | null = null;
    effect(() => {
      const root = this.workspace.vaultRoot();
      if (root === null) opened = null;
      else if (this.git.available() && root !== opened) {
        opened = root;
        untracked(() => this.onFocus());
      }
    });
    this.document.addEventListener("visibilitychange", () => {
      if (this.document.visibilityState === "visible") this.onFocus();
      else void this.onHidden();
    });
  }

  /** The window got focus. */
  onFocus(): void {
    if (this.settings.autoSync() && this.settings.autoSyncOnFocus() && this.git.available())
      this.scheduler.request();
  }

  /**
   * The app went to the background: always saves the open notes (a phone may suspend or end the
   * app without a close event), then syncs at once when sync on quit is on. Never throws.
   */
  private async onHidden(): Promise<void> {
    // `flush` swallows a failed write and writes nothing while a conflict is open: then the
    // note is not on disk and no sync starts.
    if (!(await this.saveEditors())) return;
    if (this.syncsOnQuit()) await this.syncNext();
  }

  /** Writes the open notes, also the last save of a closed editor; true when all are on disk. */
  private async saveEditors(): Promise<boolean> {
    const editors = this.tabs.panes().flatMap((pane) => pane.tabs.map((tab) => tab.editor));
    await Promise.all(
      editors.map(async (editor) => {
        await editor.settling;
        await editor.handle?.flush();
      }),
    );
    return !editors.some((editor) => editor.handle?.dirty());
  }

  private syncsOnQuit(): boolean {
    return this.settings.autoSync() && this.settings.autoSyncOnQuit() && this.git.available();
  }

  /**
   * Syncs, after the running sync when there is one (`sync` ignores a call during one). Calls
   * that wait meanwhile share one run.
   */
  private syncNext(): Promise<void> {
    if (this.git.syncState().phase !== "syncing") return this.git.sync({ auto: true });
    return (this.waiting ??= (async () => {
      while (this.git.syncState().phase === "syncing")
        await new Promise((resolve) => setTimeout(resolve, 100));
      this.waiting = null;
      await this.git.sync({ auto: true });
    })());
  }

  /**
   * Syncs once before the window closes (without waiting for idle), after the open notes are
   * written. Never throws.
   */
  async onQuit(): Promise<void> {
    if (!this.syncsOnQuit()) return;
    await Promise.race([
      this.saveEditors().then(() => this.syncNext()),
      new Promise((resolve) => setTimeout(resolve, QUIT_TIMEOUT_MS)),
    ]);
  }

  /**
   * Hooks the focus of the desktop window. The close is `CloseCoordinatorService`'s: it runs
   * `onQuit` after the editors, folds and bases are written.
   */
  async listenWindow(): Promise<void> {
    await getCurrentWindow().onFocusChanged((e) => {
      if (e.payload) this.onFocus();
    });
  }
}
