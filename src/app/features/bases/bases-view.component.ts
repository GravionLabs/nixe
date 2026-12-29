import { Component, computed, effect, inject, output, viewChild } from "@angular/core";
import type { ElementRef } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxInput, HxList, HxListRow, HxMenu, HxTooltip } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { DialogService } from "../../core/dialog/dialog.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { backend } from "../../core/file/backend";
import { isBasePath, joinPath } from "../../core/markdown/paths";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseRename } from "./base-rename";

/** One `.base` file of the vault in the Bases view. */
export interface BaseRow {
  /** Vault-relative path. */
  path: string;
  /** The file name without `.base`. */
  name: string;
  /** The vault-relative folder; empty for the vault root. */
  folder: string;
}

/** The `.base` files among the vault-relative `files`, by name, then by folder. */
export function baseRows(files: readonly string[]): BaseRow[] {
  return files
    .filter((path) => isBasePath(path))
    .map((path) => {
      const slash = path.lastIndexOf("/");
      return {
        path,
        name: path.slice(slash + 1, -".base".length),
        folder: slash < 0 ? "" : path.slice(0, slash),
      };
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) ||
        a.folder.localeCompare(b.folder),
    );
}

/** Sidebar: every base of the vault; a click opens it, the button creates a new one (#670). */
@Component({
  selector: "app-bases",
  imports: [HxButton, HxInput, HxList, HxListRow, HxMenu, HxTooltip],
  templateUrl: "./bases-view.component.html",
  styleUrl: "./bases-view.component.css",
})
export class BasesViewComponent {
  private readonly dialogs = inject(DialogService);
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);
  private readonly ops = inject(VaultOpsService);
  private readonly undo = inject(VaultUndoService);
  private readonly shell = inject(ShellService);
  private readonly contextMenu = viewChild<HxMenu>("contextMenu");
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>("nameInput");

  /** The inline rename of a row (#969): the rename of the file tree. */
  protected readonly rename = new BaseRename(() => this.ops);
  /** The row the context menu was opened on. */
  private menuRow: BaseRow | null = null;
  protected readonly menuItems: HxMenuItem[] = [
    {
      label: $localize`:@@base.edit:Edit base`,
      command: () => this.onMenuRow((row) => this.edit(row)),
    },
    {
      label: $localize`:@@base.rename.menu:Rename`,
      command: () => this.onMenuRow((row) => this.beginRename(row)),
    },
    {
      label: $localize`:@@base.duplicate:Duplicate`,
      command: () => this.onMenuRow((row) => this.duplicate(row)),
    },
    {
      label: $localize`:@@base.reveal:Reveal in file tree`,
      command: () => this.onMenuRow((row) => this.revealInTree(row)),
    },
    {
      label: $localize`:@@base.delete:Delete`,
      command: () => this.onMenuRow((row) => this.delete(row)),
    },
  ];

  constructor() {
    effect(() => {
      const input = this.nameInput()?.nativeElement;
      if (!input) return;
      input.focus();
      input.select();
    });
  }

  /** A failure to report, as the other views do. */
  readonly failed = output<string>();

  protected readonly rows = computed(() => baseRows(this.workspace.vaultFiles() ?? []));
  private readonly openBase = computed(() => this.tabs.activeTab().base());

  protected isCurrent(row: BaseRow): boolean {
    return this.openBase() === this.absolute(row);
  }

  protected open(row: BaseRow): void {
    this.tabs.openBase(this.absolute(row));
  }

  /** The hover action: the base opens in its tab in the YAML mode. */
  protected async edit(row: BaseRow): Promise<void> {
    try {
      await this.tabs.editBase(this.absolute(row));
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  private onMenuRow(run: (row: BaseRow) => unknown): void {
    if (this.menuRow) void run(this.menuRow);
  }

  /** `<Name> copy.base` beside the base; its name opens in the inline rename. */
  protected async duplicate(row: BaseRow): Promise<void> {
    try {
      const copy = await this.ops.duplicateBase(this.absolute(row));
      this.rename.begin(copy);
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  /** Switches the sidebar to the file tree and expands the folders of the base. */
  protected async revealInTree(row: BaseRow): Promise<void> {
    try {
      this.shell.show("files");
      await this.workspace.reveal(this.absolute(row));
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  /**
   * Moves the base to the trash of the vault; the toast offers Undo. Notes that embed it are
   * listed first and a refusal keeps the base.
   */
  protected async delete(row: BaseRow): Promise<void> {
    try {
      const notes = await this.embeddingNotes(row);
      if (notes.length > 0) {
        const shown = notes.slice(0, 10).map((n) => `• ${n}`);
        if (notes.length > shown.length)
          shown.push(
            $localize`:@@base.delete.more:… and ${notes.length - shown.length}:count: more`,
          );
        const ok = await this.dialogs.ask(
          $localize`:@@base.delete.embedded:The base ${row.name}:name: is embedded in ${notes.length}:count: note(s). They will show it as missing.\n\n${shown.join("\n")}:list:`,
          {
            title: $localize`:@@base.delete.title:Delete base`,
            okLabel: $localize`:@@base.delete.ok:Delete`,
          },
        );
        if (!ok) return;
      }
      const root = this.workspace.vaultRoot();
      const path = this.absolute(row);
      const trashed = await this.ops.trashRestorable(path);
      this.undo.notice.set({
        text: $localize`:@@base.delete.done:Deleted “${row.name}:name:”`,
        undo: true,
        error: false,
        run: () => this.restore(root, row, path, trashed),
      });
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  private async embeddingNotes(row: BaseRow): Promise<string[]> {
    const links = await backend.backlinks(row.path).catch(() => []);
    return [...new Set(links.filter((l) => l.kind === "embed").map((l) => l.source))];
  }

  /** Undo of `delete`: the base comes back where it was. */
  private async restore(
    root: string | null,
    row: BaseRow,
    path: string,
    trashed: string,
  ): Promise<void> {
    // Another vault may be open meanwhile: the path means another file there.
    if (this.workspace.vaultRoot() !== root) return;
    try {
      await this.ops.restore(trashed, path);
      this.undo.notice.set({
        text: $localize`:@@base.delete.restored:Restored “${row.name}:name:”`,
        undo: false,
        error: false,
      });
    } catch (err) {
      this.failed.emit(commandErrorMessage(err));
    }
  }

  protected beginRename(row: BaseRow): void {
    this.rename.begin(this.absolute(row));
  }

  protected isRenaming(row: BaseRow): boolean {
    return this.rename.editing() === this.absolute(row);
  }

  protected commitRename(row: BaseRow, input: HTMLInputElement): Promise<boolean> {
    return this.rename.commit(this.absolute(row), input.value);
  }

  protected openMenu(event: MouseEvent, row: BaseRow): void {
    event.preventDefault();
    this.menuRow = row;
    this.contextMenu()?.showAt(
      { x: event.clientX, y: event.clientY },
      event.currentTarget as Element | null,
    );
  }

  /** The **…** button: the menu opens below the button. */
  protected openMenuFrom(button: HTMLElement, row: BaseRow): void {
    const box = button.getBoundingClientRect();
    this.menuRow = row;
    this.contextMenu()?.showAt({ x: box.left, y: box.bottom }, button);
  }

  /** Runs the command "New base", so both create the base in the same place. */
  protected newBase(): void {
    if (!this.commands.execute("new-base")) this.failed.emit("A new base needs an open vault.");
  }

  private absolute(row: BaseRow): string {
    return joinPath(this.workspace.vaultRoot() ?? "", row.path);
  }
}
