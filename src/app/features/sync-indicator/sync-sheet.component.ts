import type { OnDestroy } from "@angular/core";
import { Component, computed, effect, inject, output, signal, untracked } from "@angular/core";
import { HxButton, HxDrawer, HxList, HxListRow } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import type { ConflictPair, GitChange } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { ChangesService } from "../../core/git/changes.service";
import { ConflictService } from "../../core/git/conflict.service";
import { GitService } from "../../core/git/git.service";
import { syncSummary, timeAgo } from "../../core/git/sync-summary";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";
import { isMarkdownPath, joinPath } from "../../core/markdown/paths";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { noteLabel } from "../../shared/panel/note-label";
import { NoteTitleComponent } from "../../shared/panel/note-title.component";
import { SyncSheetService } from "./sync-sheet.service";
import { SyncStateService, syncStatusLabel } from "./sync-state.service";

/**
 * The sync sheet of the phone (#1408): from the bottom, with the state of the vault, the last sync,
 * "Sync now", the conflicts with the ways to settle them (#1459) and the notes the last sync changed.
 * A note that opens closes it.
 */
@Component({
  selector: "app-sync-sheet",
  imports: [HxButton, HxDrawer, HxList, HxListRow, NoteTitleComponent],
  templateUrl: "./sync-sheet.component.html",
  styleUrl: "./sync-sheet.component.css",
})
export class SyncSheetComponent implements OnDestroy {
  protected readonly sheet = inject(SyncSheetService);
  protected readonly sync = inject(SyncStateService);
  protected readonly git = inject(GitService);
  protected readonly changes = inject(ChangesService);
  private readonly conflict = inject(ConflictService);
  private readonly doc = inject(DocumentService);
  private readonly workspace = inject(WorkspaceService);
  private readonly settingsPage = inject(SettingsPageService);
  private readonly commands = inject(CommandRegistry);

  readonly failed = output<string>();

  /** True while a conflict is being settled: no second action starts. */
  protected readonly settling = signal(false);
  protected readonly isNote = isMarkdownPath;

  protected readonly stateLabel = computed(() => {
    const state = this.sync.state();
    return state === null ? "" : syncStatusLabel(state);
  });

  /** What is behind the state; empty when the label says it all. */
  protected readonly detail = computed(() => {
    const status = this.git.status();
    const state = this.sync.state();
    if (status && state === "changes") return syncSummary(status, null, 0);
    if (state !== "conflict") return "";
    const n = this.sync.conflicts();
    return pluralForm(n) === "one"
      ? $localize`:@@syncSheet.conflicts.one:${n}:count: note was changed in two places`
      : $localize`:@@syncSheet.conflicts.other:${n}:count: notes were changed in two places`;
  });

  protected readonly lastSync = computed(() => {
    // Read so that the time is counted again every time the sheet opens.
    this.sheet.visible();
    const then = this.git.lastSynced();
    return then === null
      ? $localize`:@@syncSheet.lastSync.none:No sync since the app started`
      : $localize`:@@syncSheet.lastSync.at:Last sync: ${timeAgo(then, Date.now())}:ago:`;
  });

  /** A sync that waits for a token never ends: say so and lead to where it is entered. */
  protected readonly tokenNotice = computed(() => {
    const prompt = this.git.tokenPrompt();
    if (prompt) {
      return prompt.reason === "failed"
        ? $localize`:@@git.token.rejected:GitHub rejected the access token.`
        : $localize`:@@git.token.needed:GitHub needs an access token.`;
    }
    return this.git.status()?.hasRemote && !this.git.tokenStored()
      ? $localize`:@@git.token.missing:No access token stored yet.`
      : "";
  });

  constructor() {
    effect(() => {
      this.doc.path();
      untracked(() => this.sheet.close());
    });
    // A vault without a repository has no indicator and no sheet.
    effect(() => {
      if (this.git.status() === null) untracked(() => this.sheet.close());
    });
  }

  ngOnDestroy(): void {
    // A layout without this sheet (a wider window) must not bring it back open later.
    this.sheet.close();
  }

  protected openLabel(path: string): string {
    return $localize`:@@changes.row.openLabel:Open ${noteLabel(path).title}:title:`;
  }

  protected async open(change: GitChange): Promise<void> {
    if (change.kind !== "deleted") await this.openNote(change.path);
  }

  protected async openNote(path: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (root === null) return;
    try {
      await this.doc.open(joinPath(root, path));
      this.sheet.close();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected async keep(pair: ConflictPair, which: "original" | "copy"): Promise<void> {
    if (this.settling()) return;
    this.settling.set(true);
    try {
      await this.conflict.settle(pair, which);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    } finally {
      this.settling.set(false);
    }
  }

  protected openSyncSettings(): void {
    this.sheet.close();
    this.settingsPage.select("sync");
    this.commands.execute("open-settings");
  }
}
