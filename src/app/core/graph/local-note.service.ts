import { Injectable, effect, inject, signal, untracked } from "@angular/core";

import { isMarkdownPath, toSlashes } from "../markdown/paths";
import { TabsService } from "../tabs/tabs.service";
import { remapPath } from "../workspace/file-ops";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";

/** The note a local graph is about: the last one that was active in either pane. */
@Injectable({ providedIn: "root" })
export class LocalNoteService {
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);

  /** Absolute path; null before the first note below a folder of the vault was active. */
  readonly path = signal<string | null>(null);

  constructor() {
    // A view (also the Graph tab), an empty tab and a file outside the vault change nothing.
    effect(() => {
      const tab = this.tabs.activeTab();
      const path = tab.view() === null ? tab.doc.path() : null;
      if (path === null || !isMarkdownPath(path)) return;
      const vault = this.workspace.vaultRoot();
      const roots = this.workspaces.searchRoots()?.map((root) => root.path) ?? [vault];
      const below = roots.some(
        (root) => root !== null && path.startsWith(`${toSlashes(root).replace(/\/$/, "")}/`),
      );
      if (below) untracked(() => this.path.set(path));
    });
  }

  /** `from` (a note or a folder) was renamed to `to`. */
  renamed(from: string, to: string): void {
    this.path.update((path) => path && remapPath(path, from, to));
  }
}
