import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import { DialogService } from "../dialog/dialog.service";
import type { ProfileInfo, ProfileReport } from "../file/backend";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { commandErrorMessage } from "../i18n/command-error";
import { uiLocale } from "../i18n/ui-locale";
import { joinPath } from "../markdown/paths";
import { SettingsService } from "../settings/settings.service";
import { skillsAddPreset } from "../terminal/terminal-presets";
import { TerminalService } from "../terminal/terminal.service";
import { VaultProfilesService } from "./vault-profiles.service";
import { WorkspaceService } from "./workspace.service";

/** The language code of the UI (`en-US` is `en`). */
function uiLanguage(): string {
  return uiLocale().split("-")[0].toLowerCase();
}

/**
 * "New vault…" (#1088): the folder, the profiles and the language of a vault to create, the
 * preview of what the core would write, and the creation. The core refuses a folder that is not
 * empty and removes what a failed run wrote (`vault_create_from_profiles`).
 */
@Injectable({ providedIn: "root" })
export class NewVaultService {
  private readonly dialog = inject(DialogService);
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly settings = inject(SettingsService);
  private readonly terminal = inject(TerminalService);
  private readonly vaultProfiles = inject(VaultProfilesService);

  readonly visible = signal(false);
  readonly profiles = signal<ProfileInfo[]>([]);
  readonly folder = signal("");
  readonly selected = signal<string[]>([]);
  private readonly pickedLanguage = signal<string | null>(null);
  /** The URL of the remote `origin` to connect; empty skips it. */
  readonly remote = signal("");
  /** Install the skills of the profiles in a terminal tab (desktop only). */
  readonly installSkills = signal(true);
  readonly creating = signal(false);
  readonly error = signal("");
  /** What creating would write; null while nothing can be planned. */
  readonly preview = signal<ProfileReport[] | null>(null);
  private planned = 0;

  /** The languages of the chosen profiles. */
  readonly languages = computed(() => {
    const chosen = this.profiles().filter((p) => this.selected().includes(p.id));
    return [...new Set(chosen.flatMap((p) => p.languages))];
  });

  /** The picked language, else the UI language when a chosen profile has it, else English. */
  readonly language = computed(() => {
    const picked = this.pickedLanguage();
    if (picked !== null) return picked;
    return this.languages().includes(uiLanguage()) ? uiLanguage() : "en";
  });

  /** The new paths the preview lists: a folder ends with `/`; each path once. */
  readonly previewPaths = computed(() => {
    const paths = new Set<string>();
    for (const report of this.preview() ?? [])
      for (const change of report.paths) if (change.status === "created") paths.add(change.path);
    return [...paths];
  });

  /** The rules for agents of the chosen profiles from a repository, to read before they are written. */
  readonly foreignRules = computed(() =>
    (this.preview() ?? []).flatMap((report) =>
      report.repository && report.rules
        ? [{ profile: report.profile, repository: report.repository, text: report.rules }]
        : [],
    ),
  );

  /** The skills of the chosen profiles, each once. */
  readonly skills = computed(() => {
    const chosen = this.profiles().filter((p) => this.selected().includes(p.id));
    return [...new Set(chosen.flatMap((p) => p.skills))];
  });

  /** The terminal, and with it the install of the skills, exists on this device (not on iOS). */
  get canInstallSkills(): boolean {
    return this.terminal.supported;
  }

  readonly canCreate = computed(
    () =>
      !this.creating() &&
      this.folder() !== "" &&
      this.selected().length > 0 &&
      this.preview() !== null,
  );

  constructor() {
    // A profile copied or deleted in `Vault profiles…`, which opens over this dialog (#1242).
    effect(() => {
      if (this.vaultProfiles.revision() === 0) return;
      untracked(() => {
        if (this.visible()) void this.reloadProfiles();
      });
    });
  }

  /** Opens the dialog with a fresh form. */
  async open(): Promise<void> {
    if (this.creating()) return;
    this.folder.set("");
    this.selected.set([]);
    this.pickedLanguage.set(null);
    this.remote.set("");
    this.installSkills.set(true);
    this.preview.set(null);
    this.error.set("");
    this.visible.set(true);
    try {
      this.profiles.set(await backend.vaultProfiles());
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  /** Reads the profiles again; a ticked one that is gone is unticked. */
  async reloadProfiles(): Promise<void> {
    // What was shown may no longer be what is written: nothing is created until it is planned again.
    this.planned++;
    this.preview.set(null);
    try {
      const profiles = await backend.vaultProfiles();
      this.profiles.set(profiles);
      this.selected.update((ids) => ids.filter((id) => profiles.some((p) => p.id === id)));
      await this.refresh();
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  close(): void {
    if (this.creating()) return;
    this.visible.set(false);
  }

  async chooseFolder(): Promise<void> {
    const picked = await this.dialog.open({ directory: true, multiple: false });
    if (typeof picked !== "string") return;
    this.folder.set(picked);
    await this.refresh();
  }

  async toggle(id: string): Promise<void> {
    const current = this.selected();
    this.selected.set(current.includes(id) ? current.filter((i) => i !== id) : [...current, id]);
    await this.refresh();
  }

  async setLanguage(language: string): Promise<void> {
    this.pickedLanguage.set(language);
    await this.refresh();
  }

  /** Plans the creation (a dry run); a refusal, for example a folder that is not empty, is the error. */
  async refresh(): Promise<void> {
    const turn = ++this.planned;
    this.error.set("");
    if (this.folder() === "" || this.selected().length === 0) {
      this.preview.set(null);
      return;
    }
    try {
      const reports = await backend.vaultCreateFromProfiles(
        this.folder(),
        this.selected(),
        this.language(),
        true,
      );
      if (turn === this.planned) this.preview.set(reports);
    } catch (err) {
      if (turn !== this.planned) return;
      this.preview.set(null);
      this.error.set(commandErrorMessage(err));
    }
  }

  /**
   * Creates the vault, makes it a Git repository, opens it on its welcome note and installs the
   * skills when asked. Never throws: a refusal of the creation is in `error` and nothing stays
   * written; a failure of Git or of the install is a notice and the vault opens anyway (#1100).
   */
  async create(): Promise<void> {
    if (!this.canCreate()) return;
    this.creating.set(true);
    this.error.set("");
    const folder = this.folder();
    const skills = this.skills();
    const install = this.canInstallSkills && this.installSkills();
    let welcome: string | undefined;
    const problems: string[] = [];
    try {
      const reports = await backend.vaultCreateFromProfiles(
        folder,
        this.selected(),
        this.language(),
        false,
        !this.canInstallSkills ? "computer" : install ? "installing" : "later",
      );
      welcome = reports.find((r) => r.welcome)?.welcome;
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      this.creating.set(false);
      return;
    }
    try {
      await backend.vaultInitGit(
        folder,
        this.remote().trim() || null,
        this.settings.gitAuthorName().trim() || null,
        this.settings.gitAuthorEmail().trim() || null,
      );
    } catch (err) {
      problems.push(gitFailed(commandErrorMessage(err)));
    }
    try {
      await this.workspace.openFolder(folder, { openDefaultPage: false });
      if (welcome) await this.doc.open(joinPath(this.workspace.vaultRoot() ?? folder, welcome));
      this.visible.set(false);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
      this.creating.set(false);
      return;
    }
    if (install && skills.length > 0) {
      // A missing npx is shown as the terminal's notice with what to install.
      await this.terminal.openPreset(skillsAddPreset(skills)).catch(() => false);
    }
    if (problems.length > 0) this.workspace.notice.set(problems.join(" "));
    this.creating.set(false);
  }
}

export const gitFailed = (reason: string): string =>
  $localize`:@@newVault.gitFailed:The vault was created, but not put under Git: ${reason}:reason:`;
