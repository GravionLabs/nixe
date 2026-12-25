import { Injectable, inject } from "@angular/core";

import { PaletteService } from "../commands/palette.service";
import { backend } from "../file/backend";
import { basename, joinPath } from "../markdown/paths";
import { AppActionsService } from "../shell/app-actions.service";
import { VaultOpsService } from "./vault-ops.service";
import { WorkspaceService } from "./workspace.service";
import { WorkspacesService } from "./workspaces.service";

/** 'Move to…' (#1944): the palette as a folder chooser for `VaultOpsService.move`. */
@Injectable({ providedIn: "root" })
export class MoveToService {
  private readonly palette = inject(PaletteService);
  private readonly ops = inject(VaultOpsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly actions = inject(AppActionsService);

  /**
   * The root `path` can be moved inside: the vault or a further root of the workspace, the deepest
   * one that holds it. Null for a root itself and for a path outside every root.
   */
  rootOf(path: string): string | null {
    const roots = [
      this.workspace.vaultRoot(),
      ...this.workspace.extraRoots().map((n) => n.dirPath),
    ].filter((root): root is string => root !== null);
    if (roots.includes(path)) return null;
    return (
      roots.filter((root) => path.startsWith(`${root}/`)).sort((a, b) => b.length - a.length)[0] ??
      null
    );
  }

  /**
   * Opens the chooser with the root of `path` and every folder of it, without the folder `path` is
   * in and, for a folder, without itself and the folders below it. The chosen folder gets `path`;
   * `moved` gets the new path, unless nothing moved. A refusal is shown as an error, also when the
   * view that asked is gone by then (the drawer of the phone).
   */
  async choose(path: string, moved: (paths: string[]) => void = () => undefined): Promise<void> {
    const root = this.rootOf(path);
    if (root === null) return;
    const folders = await backend.listFolders(root);
    const parent = path.slice(0, path.lastIndexOf("/"));
    const rootLabel =
      root === this.workspace.vaultRoot()
        ? $localize`:@@move.vaultRoot:/ (vault root)`
        : `/ (${this.workspaces.rootName(root)})`;
    const targets = [
      { label: rootLabel, dir: root },
      ...folders.map((folder) => ({ label: folder, dir: joinPath(root, folder) })),
    ].filter(({ dir }) => dir !== path && !dir.startsWith(`${path}/`));
    this.palette.choose(
      targets.map(({ label, dir }) => ({
        label,
        current: dir === parent,
        run: () =>
          this.actions.run(async () => {
            const paths = await this.ops.move([path], dir);
            if (paths.length > 0) moved(paths);
          }),
      })),
      $localize`:@@move.title:Move ${basename(path)}:name: to…`,
    );
  }
}
