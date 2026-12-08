import type { QueryList } from "@angular/core";
import {
  Component,
  EventEmitter,
  Output,
  ViewChildren,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import {
  HxAutoComplete,
  HxButton,
  HxField,
  HxForm,
  HxInput,
  HxMessage,
  HxMessageService,
  HxSkeleton,
} from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import type { RoleFaults, RoleRow } from "../../core/workspace/vault-config-form";
import {
  addRole,
  dropEmptyRole,
  formFaults,
  readRoles,
  removeRole,
  restoreRole,
  roleNameFault,
  setRoleDescription,
  setRoleFolder,
} from "../../core/workspace/vault-config-form";
import type { ConfigFault } from "../../core/workspace/vault-config-schema";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConfigFieldsComponent } from "./config-fields.component";

const NO_FAULTS: RoleFaults = {};

/**
 * The form of the draft of `.nixe/config.json`: the folder roles as a table (#1094), then the file
 * roles and the single fields (`ConfigFieldsComponent`). It edits the text of
 * `VaultConfigEditService`, so validation, save and conflict are those of the JSON editor.
 */
@Component({
  selector: "app-config-roles",
  imports: [
    ConfigFieldsComponent,
    HxAutoComplete,
    HxButton,
    HxField,
    HxForm,
    HxInput,
    HxMessage,
    HxSkeleton,
  ],
  templateUrl: "./config-roles.component.html",
  styleUrls: ["./config-table.css", "./config-roles.component.css"],
})
export class ConfigRolesComponent {
  protected readonly edit = inject(VaultConfigEditService);
  private readonly workspace = inject(WorkspaceService);
  private readonly messages = inject(HxMessageService);
  /** The draft cannot be shown as a table and the user asks for the text. */
  // `@Output` and `@ViewChildren` (not the signal forms) so they also work in the JIT-compiled tests.
  @Output() readonly editJson = new EventEmitter<void>();

  /** Null: the draft is no valid JSON. Empty while the file is not read. */
  protected readonly rows = computed<RoleRow[] | null>(() => {
    const text = this.edit.text();
    return text === null ? [] : readRoles(text);
  });
  private readonly core = signal<ConfigFault[]>([]);
  protected readonly faults = computed(() =>
    formFaults(
      this.edit.text() ?? "",
      this.core(),
      $localize`:@@workspace.role.errorDescription:An own role needs a description.`,
      $localize`:@@vaultConfig.form.needsFile:A file role needs a file.`,
    ),
  );

  private readonly folders = signal<string[]>([]);
  private readonly query = signal("");
  protected readonly suggestions = computed(() => {
    const query = this.query().toLowerCase();
    return this.folders().filter((f) => f.toLowerCase().includes(query));
  });
  @ViewChildren(HxAutoComplete) private pickers?: QueryList<HxAutoComplete>;

  /** A picker is being written from the draft: what it reports is no edit. */
  private syncing = false;

  protected readonly name = signal("");
  protected readonly nameFault = signal<string | undefined>(undefined);

  constructor() {
    const root = this.workspace.vaultRoot();
    if (root !== null) {
      // The command log has a failure already; the folder can still be typed.
      void backend
        .listFolders(root)
        .then((folders) => this.folders.set(folders))
        .catch(() => undefined);
    }
    effect(() => {
      const text = this.edit.text();
      if (text === null) return;
      void backend
        .validateVaultConfig(text)
        .catch(() => [])
        .then((faults) => {
          if (text === this.edit.text()) this.core.set(faults);
        });
    });
    // A picker keeps what was typed into it: a read, a reload or a save writes the file's value,
    // once the rows of the new text are rendered.
    afterRenderEffect(() => {
      this.edit.revision();
      untracked(() => {
        const rows = this.rows() ?? [];
        this.pickers?.forEach((picker, i) => this.write(picker, rows[i]?.path ?? ""));
      });
    });
  }

  private write(picker: HxAutoComplete, path: string): void {
    this.syncing = true;
    picker.writeValue(path || null);
    this.syncing = false;
  }

  protected faultsOf(role: string): RoleFaults {
    return this.faults().roles.get(role) ?? NO_FAULTS;
  }

  protected folderLabel(role: string): string {
    return $localize`:@@vaultConfig.form.folderOf:Folder of ${role}:role:`;
  }

  protected descriptionLabel(role: string): string {
    return $localize`:@@vaultConfig.form.descriptionOf:Description of ${role}:role:`;
  }

  protected removeLabel(role: string): string {
    return $localize`:@@vaultConfig.form.removeRole:Remove role ${role}:role:`;
  }

  protected search(query: string): void {
    this.query.set(query);
  }

  private change(next: (text: string) => string): void {
    const text = this.edit.text();
    if (text !== null) this.edit.edit(next(text));
  }

  protected setFolder(role: string, value: unknown): void {
    if (this.syncing) return;
    this.change((text) => setRoleFolder(text, role, typeof value === "string" ? value : ""));
  }

  protected setDescription(role: string, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.change((text) => setRoleDescription(text, role, value));
  }

  protected leaveFolder(role: string): void {
    this.query.set("");
    this.dropEmpty(role);
  }

  protected dropEmpty(role: string): void {
    this.change((text) => dropEmptyRole(text, role));
  }

  protected remove(row: RoleRow, index: number, event: Event): void {
    // The button goes away: the focus stays in the form, so the keyboard and `Mod+S` still work.
    const element = (event.target as HTMLElement).closest(".row");
    const next = element?.nextElementSibling ?? element?.previousElementSibling;
    (row.standard ? element : next)?.querySelector("input")?.focus();
    const before = this.edit.text();
    this.change((text) => removeRole(text, row.role));
    if (before !== null) this.offerUndo(before, row.role);
    // A standard role stays as an empty row.
    const picker = this.pickers?.get(index);
    if (row.standard && picker) this.write(picker, "");
  }

  /** The toast outlives the form, so Undo writes into the draft only (of the same vault). */
  private offerUndo(before: string, role: string): void {
    const root = this.workspace.vaultRoot();
    this.messages.add({
      severity: "info",
      summary: $localize`:@@vaultConfig.form.removed:Role ${role}:role: removed.`,
      life: 8000,
      action: {
        label: $localize`:@@app.undo:Undo`,
        run: () => {
          if (this.workspace.vaultRoot() !== root) return;
          this.change((text) => restoreRole(text, before, role));
        },
      },
    });
  }

  protected add(event: Event): void {
    event.preventDefault();
    const text = this.edit.text();
    const name = this.name().trim();
    if (text === null) return;
    const fault = roleNameFault(text, name);
    if (fault === "invalid") {
      this.nameFault.set(
        $localize`:@@vaultConfig.form.nameInvalid:A role name has letters, digits, - and _ only.`,
      );
    } else if (fault === "taken") {
      this.nameFault.set(
        $localize`:@@vaultConfig.form.nameTaken:This role is in the table already.`,
      );
    } else {
      this.edit.edit(addRole(text, name));
      this.name.set("");
      this.nameFault.set(undefined);
    }
  }

  protected typeName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
    this.nameFault.set(undefined);
  }
}
