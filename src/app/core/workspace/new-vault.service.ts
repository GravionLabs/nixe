import { Injectable, computed, inject, signal } from "@angular/core";
import { open } from "@tauri-apps/plugin-dialog";

import type { ProfileInfo, ProfileReport } from "../file/backend";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { uiLocale } from "../i18n/ui-locale";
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
  private readonly workspace = inject(WorkspaceService);

  readonly visible = signal(false);
  readonly profiles = signal<ProfileInfo[]>([]);
  readonly folder = signal("");
  readonly selected = signal<string[]>([]);
  private readonly pickedLanguage = signal<string | null>(null);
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

  readonly canCreate = computed(
    () =>
      !this.creating() &&
      this.folder() !== "" &&
      this.selected().length > 0 &&
      this.preview() !== null,
  );

  /** Opens the dialog with a fresh form. */
  async open(): Promise<void> {
    if (this.creating()) return;
    this.folder.set("");
    this.selected.set([]);
    this.pickedLanguage.set(null);
    this.preview.set(null);
    this.error.set("");
    this.visible.set(true);
    try {
      this.profiles.set(await backend.vaultProfiles());
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  close(): void {
    if (this.creating()) return;
    this.visible.set(false);
  }

  async chooseFolder(): Promise<void> {
    const picked = await open({ directory: true, multiple: false });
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

  /** Creates the vault and opens it. Never throws: a refusal is in `error`, nothing stays written. */
  async create(): Promise<void> {
    if (!this.canCreate()) return;
    this.creating.set(true);
    this.error.set("");
    try {
      await backend.vaultCreateFromProfiles(this.folder(), this.selected(), this.language(), false);
      await this.workspace.openFolder(this.folder());
      this.visible.set(false);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    } finally {
      this.creating.set(false);
    }
  }
}
