import { Component, inject } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { HxCommandPalette } from "@gravionlabs/helix-app";
import { HxConfirmDialog, HxToast } from "@gravionlabs/helix-ui";

import { ComposerService } from "../../core/composer/composer.service";
import { PaletteService } from "../../core/commands/palette.service";
import { CloneService } from "../../core/git/clone.service";
import { HighlightsService } from "../../core/highlights/highlights.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { PluginModals } from "../../core/plugins/plugin-modals";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { LicensesService } from "../../core/settings/licenses.service";
import { ReleaseNotesService } from "../../core/updater/release-notes.service";
import { SkillsService } from "../../core/skills/skills.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { NewVaultService } from "../../core/workspace/new-vault.service";
import { VaultProfilesService } from "../../core/workspace/vault-profiles.service";
import { CloneComponent } from "../clone/clone.component";
import { ComposerComponent } from "../composer/composer.component";
import { FolderRoleComponent } from "../folder-role/folder-role.component";
import { HighlightCommentDialogComponent } from "../highlights/highlight-comment-dialog.component";
import { LicensesDialogComponent } from "../licenses/licenses-dialog.component";
import { LinkPreviewComponent } from "../link-preview/link-preview.component";
import { LinkActionsService } from "../../core/links/link-actions.service";
import { LinkDialogComponent } from "../links/link-dialog.component";
import { NewLinkComponent } from "../links/new-link.component";
import { NewVaultComponent } from "../new-vault/new-vault.component";
import { PaletteOverlayDirective } from "../palette/palette-overlay.directive";
import { PhotoInboxComponent } from "../photo-inbox/photo-inbox.component";
import { PluginModalComponent } from "../plugin-modal/plugin-modal.component";
import { ReleaseNotesDialogComponent } from "../release-notes/release-notes-dialog.component";
import { ScriptInputsDialogComponent } from "../scripts/script-inputs-dialog.component";
import { ScriptNameDialogComponent } from "../scripts/script-name-dialog.component";
import { ScriptOfferedDialogComponent } from "../scripts/script-offered-dialog.component";
import { ScriptTrustDialogComponent } from "../scripts/script-trust-dialog.component";
import { SkillRunDialogComponent } from "../skills/skill-run-dialog.component";
import { SaveVaultProfileComponent } from "../vault-profiles/save-vault-profile.component";
import { VaultProfilesComponent } from "../vault-profiles/vault-profiles.component";
import { RootChoiceComponent } from "../workspace/root-choice.component";

/**
 * The dialogs and overlays of the app (#1403): one set for both shells, so the desktop shell and the
 * mobile shell hold only their frame. Also the one `hx-toast` and the one `hx-confirm-dialog`.
 */
@Component({
  selector: "app-overlays",
  imports: [
    HxConfirmDialog,
    HxToast,
    CloneComponent,
    ComposerComponent,
    FolderRoleComponent,
    HighlightCommentDialogComponent,
    LicensesDialogComponent,
    LinkDialogComponent,
    LinkPreviewComponent,
    NewLinkComponent,
    NewVaultComponent,
    HxCommandPalette,
    PaletteOverlayDirective,
    PhotoInboxComponent,
    PluginModalComponent,
    ReleaseNotesDialogComponent,
    RootChoiceComponent,
    SaveVaultProfileComponent,
    ScriptInputsDialogComponent,
    ScriptNameDialogComponent,
    ScriptOfferedDialogComponent,
    ScriptTrustDialogComponent,
    SkillRunDialogComponent,
    VaultProfilesComponent,
  ],
  templateUrl: "./app-overlays.component.html",
  styleUrl: "./app-overlays.component.css",
})
export class AppOverlaysComponent {
  protected readonly actions = inject(AppActionsService);
  protected readonly composer = inject(ComposerService);
  protected readonly newVault = inject(NewVaultService);
  protected readonly vaultProfiles = inject(VaultProfilesService);
  protected readonly cloneVault = inject(CloneService);
  protected readonly folderRoles = inject(FolderRolesService);
  protected readonly newLink = inject(NewLinkService);
  protected readonly linkActions = inject(LinkActionsService);
  protected readonly scripts = inject(ScriptsService);
  protected readonly scriptTriggers = inject(ScriptTriggersService);
  protected readonly highlights = inject(HighlightsService);
  protected readonly skills = inject(SkillsService);
  protected readonly licenses = inject(LicensesService);
  protected readonly releaseNotes = inject(ReleaseNotesService);
  protected readonly pluginModals = inject(PluginModals);

  constructor() {
    inject(PaletteService)
      .failures.pipe(takeUntilDestroyed())
      .subscribe((message) => this.actions.showError(message));
  }
}
