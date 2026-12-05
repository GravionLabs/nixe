import { Component, computed, effect, inject, output, viewChild } from "@angular/core";
import type { ElementRef } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { HxButton, HxInput, HxList, HxListRow, HxMenu, HxTooltip } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { isBasePath, joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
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
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);
  private readonly ops = inject(VaultOpsService);
  private readonly contextMenu = viewChild<HxMenu>("contextMenu");
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>("nameInput");

  /** The inline rename of a row (#969): the rename of the file tree. */
  protected readonly rename = new BaseRename(() => this.ops);
  /** The row the context menu was opened on. */
  private menuRow: BaseRow | null = null;
  protected readonly menuItems: HxMenuItem[] = [
    {
      label: $localize`:@@base.rename.menu:Rename`,
      command: () => {
        if (this.menuRow) this.beginRename(this.menuRow);
      },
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

  /** Runs the command "New base", so both create the base in the same place. */
  protected newBase(): void {
    if (!this.commands.execute("new-base")) this.failed.emit("A new base needs an open vault.");
  }

  private absolute(row: BaseRow): string {
    return joinPath(this.workspace.vaultRoot() ?? "", row.path);
  }
}
