import { Injectable, computed, inject, signal } from "@angular/core";
import { listen } from "@tauri-apps/api/event";

import { isMobileOs } from "../appearance/appearance-core";
import { DialogService } from "../dialog/dialog.service";
import type { CloneProgress } from "../file/backend";
import { CLONE_PROGRESS_EVENT, backend } from "../file/backend";
import { commandErrorMessage, commandErrorOf } from "../i18n/command-error";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { GitService } from "./git.service";

/**
 * True for the `https://<host>/...` urls the backend can clone and send the token to: github.com
 * or the configured GitHub Enterprise host.
 */
export function isCloneUrl(url: string, extraHost = ""): boolean {
  const m = /^https:\/\/([^\s@/?#]+)\/[^\s@]+$/.exec(url.trim());
  if (!m) return false;
  const host = m[1].toLowerCase();
  return host === "github.com" || (extraHost !== "" && host === extraHost.trim().toLowerCase());
}

/**
 * "Clone vault": asks for a URL and a folder, clones with progress and opens the new vault. On iOS and Android
 * it asks for the URL only: the core clones into the Documents folder of the app.
 */
@Injectable({ providedIn: "root" })
export class CloneService {
  private readonly git = inject(GitService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settings = inject(SettingsService);
  private readonly dialog = inject(DialogService);

  /** False on iOS and Android, which have no folder picker. */
  readonly picksFolder = !isMobileOs();
  readonly visible = signal(false);
  readonly url = signal("");
  /** The folder the repository is cloned into (as a subfolder named after it). */
  readonly parent = signal("");
  readonly cloning = signal(false);
  readonly progress = signal<CloneProgress | null>(null);
  readonly error = signal("");

  readonly percent = computed(() => {
    const p = this.progress();
    return p && p.total > 0 ? Math.min(100, Math.floor((p.received * 100) / p.total)) : null;
  });
  readonly canStart = computed(
    () =>
      !this.cloning() &&
      isCloneUrl(this.url(), this.settings.gitEnterpriseHost()) &&
      (!this.picksFolder || this.parent() !== ""),
  );

  open(): void {
    if (this.cloning()) return;
    this.error.set("");
    this.progress.set(null);
    this.visible.set(true);
  }

  /** Closes the dialog; a running clone is cancelled. */
  async close(): Promise<void> {
    await this.cancel();
    this.visible.set(false);
  }

  async chooseFolder(): Promise<void> {
    const selected = await this.dialog.open({ directory: true, multiple: false });
    if (typeof selected === "string") this.parent.set(selected);
  }

  /** Stops the running clone (the backend removes the partial folder) and any open token prompt. */
  async cancel(): Promise<void> {
    if (!this.cloning()) return;
    this.git.cancelTokenPrompt();
    await backend.gitCloneCancel().catch(() => undefined);
  }

  /** Clones and opens the vault. Never throws: the outcome is in `error` and `visible`. */
  async start(): Promise<void> {
    if (!this.canStart()) return;
    const url = this.url().trim();
    const parent = this.picksFolder ? this.parent() : null;
    this.cloning.set(true);
    this.error.set("");
    this.progress.set(null);
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<CloneProgress>(CLONE_PROGRESS_EVENT, (e) =>
        this.progress.set(e.payload),
      );
    } catch {
      // No progress without events; the clone itself still works.
    }
    try {
      const dest = await this.git.runRemote(() => backend.gitCloneVault(url, parent));
      await this.workspace.openFolder(dest);
      this.visible.set(false);
    } catch (err) {
      const code = commandErrorOf(err)?.code;
      const reason = commandErrorMessage(err).replace(/\.$/, "");
      this.error.set(
        code === "cancelled"
          ? $localize`:@@clone.cancelled:Clone cancelled. Clone again when you are ready`
          : code === "auth-required" || code === "auth-failed"
            ? $localize`:@@clone.auth:GitHub needs a valid access token. Check your access, then clone again`
            : $localize`:@@clone.failed:Clone failed: ${reason}:reason:. Check the URL and your access, then clone again`,
      );
    } finally {
      unlisten?.();
      this.cloning.set(false);
    }
  }
}
