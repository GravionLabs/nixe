import type { QueryList } from "@angular/core";
import {
  Component,
  EventEmitter,
  Input,
  Output,
  ViewChildren,
  afterRenderEffect,
  computed,
  inject,
  signal,
  untracked,
} from "@angular/core";
import {
  HxAutoComplete,
  HxButton,
  HxField,
  HxFieldset,
  HxForm,
  HxInput,
  HxMessageService,
} from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import type {
  ConfigField,
  FileFaults,
  FileRow,
  FormFaults,
} from "../../core/workspace/vault-config-form";
import {
  addFile,
  fileNameFault,
  readFields,
  readFiles,
  removeFile,
  restoreFile,
  setField,
  setFileDescription,
  setFilePath,
} from "../../core/workspace/vault-config-form";
import { WorkspaceService } from "../../core/workspace/workspace.service";

const NO_FAULTS: FileFaults = {};

/** The single fields with a picker, in their order in the template (after those of the file roles). */
const PICKED_FIELDS = [
  "newNotes.folder",
  "templates.folder",
  "daily.folder",
  "daily.template",
  "weekly.folder",
  "weekly.template",
  "monthly.folder",
  "monthly.template",
] as const;

/** The most files a picker lists; typing narrows the list. */
const FILE_LIMIT = 50;

/**
 * The file roles and the single fields (language, new notes, templates, daily notes) of the draft
 * of `.nixe/config.json` (#1240). Part of the form of `ConfigRolesComponent`, which gives it the
 * faults and the folders of the vault.
 */
@Component({
  selector: "app-config-fields",
  imports: [HxAutoComplete, HxButton, HxField, HxFieldset, HxForm, HxInput],
  templateUrl: "./config-fields.component.html",
  styleUrls: ["./config-table.css", "./config-fields.component.css"],
})
export class ConfigFieldsComponent {
  private readonly edit = inject(VaultConfigEditService);
  private readonly workspace = inject(WorkspaceService);
  private readonly messages = inject(HxMessageService);
  // Decorators (not the signal forms) so they also work in the JIT-compiled tests.
  @Input({ required: true }) faults!: FormFaults;
  @Input() suggestions: string[] = [];
  @Output() readonly searchFolders = new EventEmitter<string>();

  protected readonly files = computed(() => readFiles(this.edit.text() ?? ""));
  protected readonly values = computed(() => readFields(this.edit.text() ?? ""));

  @ViewChildren(HxAutoComplete) private pickers?: QueryList<HxAutoComplete>;
  /** A picker is being written from the draft: what it reports is no edit. */
  private syncing = false;

  private readonly vaultFiles = signal<string[]>([]);
  private readonly fileQuery = signal("");
  protected readonly fileSuggestions = computed(() => {
    const query = this.fileQuery().toLowerCase();
    return this.vaultFiles()
      .filter((f) => f.toLowerCase().includes(query))
      .slice(0, FILE_LIMIT);
  });

  protected readonly name = signal("");
  protected readonly nameFault = signal<string | undefined>(undefined);

  constructor() {
    const root = this.workspace.vaultRoot();
    if (root !== null) {
      // The command log has a failure already; the file can still be typed.
      void backend
        .listVaultFiles(root)
        // Hidden files (`.nixe/`, `.agents/`) are not offered.
        .then((files) => this.vaultFiles.set(files.filter((f) => !/(^|\/)\./.test(f))))
        .catch(() => undefined);
    }
    // A picker keeps what was typed into it: a read, a reload or a save writes the file's value.
    afterRenderEffect(() => {
      this.edit.revision();
      untracked(() => {
        const values = this.values();
        const paths = [
          ...this.files().map((row) => row.path),
          ...PICKED_FIELDS.map((field) => values[field]),
        ];
        this.syncing = true;
        this.pickers?.forEach((picker, i) => picker.writeValue(paths[i] || null));
        this.syncing = false;
      });
    });
  }

  protected faultsOf(role: string): FileFaults {
    return this.faults.files.get(role) ?? NO_FAULTS;
  }

  protected fileLabel(role: string): string {
    return $localize`:@@vaultConfig.form.fileOf:File of ${role}:role:`;
  }

  protected descriptionLabel(role: string): string {
    return $localize`:@@vaultConfig.form.fileDescriptionOf:Description of the file role ${role}:role:`;
  }

  protected removeLabel(role: string): string {
    return $localize`:@@vaultConfig.form.removeFileRole:Remove file role ${role}:role:`;
  }

  private change(next: (text: string) => string): void {
    const text = this.edit.text();
    if (text !== null) this.edit.edit(next(text));
  }

  protected set(field: ConfigField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.change((text) => setField(text, field, value));
  }

  protected searchFiles(query: string): void {
    this.fileQuery.set(query);
  }

  protected setValue(field: ConfigField, value: unknown): void {
    if (this.syncing) return;
    this.change((text) => setField(text, field, typeof value === "string" ? value : ""));
  }

  protected setPath(role: string, value: unknown): void {
    if (this.syncing) return;
    this.change((text) => setFilePath(text, role, typeof value === "string" ? value : ""));
  }

  protected setDescription(role: string, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.change((text) => setFileDescription(text, role, value));
  }

  protected remove(row: FileRow, event: Event): void {
    // The button goes away: the focus stays in the form, so the keyboard and `Mod+S` still work.
    const button = event.target as HTMLElement;
    const element = button.closest(".row");
    const next = element?.nextElementSibling ?? element?.previousElementSibling;
    const target = next ?? button.closest(".files")?.querySelector(".add");
    target?.querySelector("input")?.focus();
    const before = this.edit.text();
    this.change((text) => removeFile(text, row.role));
    if (before !== null) this.offerUndo(before, row.role);
  }

  /** The toast outlives the form, so Undo writes into the draft only (of the same vault). */
  private offerUndo(before: string, role: string): void {
    const root = this.workspace.vaultRoot();
    this.messages.add({
      severity: "info",
      summary: $localize`:@@vaultConfig.form.fileRemoved:File role ${role}:role: removed.`,
      life: 8000,
      action: {
        label: $localize`:@@app.undo:Undo`,
        run: () => {
          if (this.workspace.vaultRoot() !== root) return;
          this.change((text) => restoreFile(text, before, role));
        },
      },
    });
  }

  protected add(event: Event): void {
    event.preventDefault();
    const text = this.edit.text();
    const name = this.name().trim();
    if (text === null) return;
    const fault = fileNameFault(text, name);
    if (fault === "invalid") {
      this.nameFault.set(
        $localize`:@@vaultConfig.form.nameInvalid:A role name has letters, digits, - and _ only.`,
      );
    } else if (fault === "taken") {
      this.nameFault.set(
        $localize`:@@vaultConfig.form.nameTaken:This role is in the table already.`,
      );
    } else {
      this.edit.edit(addFile(text, name));
      this.name.set("");
      this.nameFault.set(undefined);
    }
  }

  protected typeName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
    this.nameFault.set(undefined);
  }
}
