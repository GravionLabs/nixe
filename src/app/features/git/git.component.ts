import { Component, inject, output } from "@angular/core";
import {
  HxButton,
  HxCheckbox,
  HxField,
  HxInput,
  HxList,
  HxListRow,
  HxTooltip,
} from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { CompareService } from "../../core/compare/compare.service";
import type { GitChange } from "../../core/file/backend";
import { backend } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { DiscardService } from "../../core/git/discard.service";
import { GitService } from "../../core/git/git.service";
import { ReviewService } from "../../core/git/review.service";
import { syncSummary } from "../../core/git/sync-summary";
import { basename, joinPath } from "../../core/markdown/paths";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { EmptyStateComponent } from "../../shared/panel/empty-state.component";
import { noteLabel } from "../../shared/panel/note-label";
import { NoteRowComponent } from "../../shared/panel/note-row.component";
import { NoteTitleComponent } from "../../shared/panel/note-title.component";
import { PanelSectionComponent } from "../../shared/panel/panel-section.component";
import { ChangesComponent } from "../changes/changes.component";
import { ReviewComponent } from "../review/review.component";
import { commandErrorMessage } from "../../core/i18n/command-error";

/** Left-hand panel: is the vault in sync, what changed, and a box to save it. */
@Component({
  selector: "app-git",
  imports: [
    ChangesComponent,
    ReviewComponent,
    PanelSectionComponent,
    NoteRowComponent,
    NoteTitleComponent,
    HxButton,
    HxCheckbox,
    HxField,
    HxInput,
    HxList,
    HxListRow,
    HxTooltip,
    EmptyStateComponent,
  ],
  templateUrl: "./git.component.html",
  styleUrl: "./git.component.css",
})
export class GitComponent {
  protected readonly git = inject(GitService);
  private readonly settingsPage = inject(SettingsPageService);
  protected readonly review = inject(ReviewService);
  private readonly discarding = inject(DiscardService);
  private readonly doc = inject(DocumentService);
  private readonly workspace = inject(WorkspaceService);
  private readonly compareView = inject(CompareService);
  private readonly commands = inject(CommandRegistry);

  protected readonly noBranch = $localize`:@@git.branch.noBranch:no branch`;

  readonly failed = output<string>();
  readonly committed = output<void>();

  protected readonly syncing = $localize`:@@git.syncing:Syncing…`;
  protected readonly syncNowLabel = $localize`:@@git.syncNow:Sync now`;

  protected includeLabel(path: string): string {
    return $localize`:@@git.row.includeLabel:Include ${this.titleOf(path)}:title: in the save`;
  }
  protected openLabel(path: string): string {
    return $localize`:@@git.row.openLabel:Open ${this.titleOf(path)}:title:`;
  }
  protected discardLabel(path: string): string {
    return $localize`:@@git.row.discardLabel:Discard changes of ${this.titleOf(path)}:title:`;
  }

  protected titleOf(path: string): string {
    return noteLabel(path).title;
  }

  /** "Save 2 of 5" when only some changes are checked; else Save, or Save and sync with a remote. */
  protected saveLabel(): string {
    const status = this.git.status();
    if (this.git.selection() === "some" && status) {
      return $localize`:@@git.save.some:Save ${this.git.selected().length}:selected: of ${status.changes.length}:total:`;
    }
    return status?.hasRemote
      ? $localize`:@@git.save.andSync:Save and sync`
      : $localize`:@@git.save.button:Save`;
  }

  /** The changed files of Git LFS, which a save leaves out; empty without any. */
  protected leftOut(): string {
    return (this.git.status()?.changes ?? [])
      .filter((c) => c.lfs)
      .map((c) => c.path)
      .join(", ");
  }

  protected summary(): string {
    const status = this.git.status();
    return status ? syncSummary(status, this.git.lastSynced(), Date.now()) : "";
  }

  protected branchTip(): string {
    const status = this.git.status();
    if (!status) return "";
    const branch =
      status.branch ??
      $localize`:Name shown in "Branch none" when no branch is checked out@@git.branch.none:none`;
    const parts = [$localize`:@@git.branch.tip:Branch ${branch}:branch:`];
    if (status.ahead) parts.push($localize`:@@git.branch.toSend:${status.ahead}:count: to send`);
    if (status.behind)
      parts.push(
        $localize`:Part of the branch line - number of versions of others waiting on the server@@git.branch.toReceive:${status.behind}:count: to receive`,
      );
    return parts.join(" · ");
  }

  /** One line when the token is missing or was rejected; empty when there is nothing to say. */
  protected tokenNotice(): string {
    const prompt = this.git.tokenPrompt();
    if (prompt) {
      return prompt.reason === "failed"
        ? $localize`:@@git.token.rejected:GitHub rejected the access token.`
        : $localize`:@@git.token.needed:GitHub needs an access token.`;
    }
    return this.git.status()?.hasRemote && !this.git.tokenStored()
      ? $localize`:@@git.token.missing:No access token stored yet.`
      : "";
  }

  /** "1.2 GB" or "340 MB". */
  protected sizeLabel(bytes: number): string {
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
  }

  protected openSyncSettings(): void {
    this.settingsPage.select("sync");
    this.commands.execute("open-settings");
  }

  protected setUp(): void {
    this.commands.execute("open-settings");
  }

  protected async addIgnores(): Promise<void> {
    try {
      await this.git.addMissingIgnores();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected async dismissIgnoreHint(): Promise<void> {
    try {
      await this.git.dismissIgnoreHint();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected async syncNow(): Promise<void> {
    await this.git.sync();
  }

  /** The row of the open note. */
  protected isCurrent(rel: string): boolean {
    const root = this.workspace.vaultRoot();
    return root !== null && this.doc.path() === joinPath(root, rel);
  }

  protected async open(rel: string): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root) return;
    try {
      await this.doc.open(joinPath(root, rel));
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  /** Asks, then takes the changes of the note back; Undo is offered afterwards. */
  protected async discard(change: GitChange): Promise<void> {
    try {
      await this.discarding.discard(change);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  /** Opens the saved version of a changed note against its text now. */
  protected async compare(change: GitChange): Promise<void> {
    try {
      const [oldText, newText] = await Promise.all([
        change.kind === "added"
          ? Promise.resolve(null)
          : backend.gitNoteVersion(change.path, "HEAD"),
        change.kind === "deleted"
          ? Promise.resolve(null)
          : backend.gitNoteVersion(change.path, null),
      ]);
      this.compareView.open({
        path: change.path,
        title: basename(change.path).replace(/\.(md|markdown|mdown|mkd)$/i, ""),
        oldLabel: $localize`:@@git.compare.saved:Saved version`,
        newLabel: $localize`:@@compare.label.now:Now`,
        oldText,
        newText,
      });
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected async save(event: Event, message: string): Promise<void> {
    event.preventDefault();
    try {
      await this.git.saveAndSync(message);
      const form = event.target as HTMLFormElement | null;
      form?.reset();
      this.committed.emit();
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }
}
