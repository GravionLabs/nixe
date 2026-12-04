import { Component, computed, inject, output } from "@angular/core";
import { HxButton, HxList, HxListRow, HxTooltip } from "@gravionlabs/helix-ui";

import { CommandRegistry } from "../../core/commands/command-registry";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { isBasePath, joinPath } from "../../core/markdown/paths";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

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
  imports: [HxButton, HxList, HxListRow, HxTooltip],
  templateUrl: "./bases-view.component.html",
  styleUrl: "./bases-view.component.css",
})
export class BasesViewComponent {
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly commands = inject(CommandRegistry);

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

  /** Runs the command "New base", so both create the base in the same place. */
  protected newBase(): void {
    if (!this.commands.execute("new-base")) this.failed.emit("A new base needs an open vault.");
  }

  private absolute(row: BaseRow): string {
    return joinPath(this.workspace.vaultRoot() ?? "", row.path);
  }
}
