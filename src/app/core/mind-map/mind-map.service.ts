import { Injectable, inject, signal, type WritableSignal } from "@angular/core";

import type { MindMapStart, RootArg } from "../file/backend";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { noteStart } from "./mind-map-start";

export const DEPTHS = [1, 2, 3, 4] as const;

/** What the user chose in a mind map tab. */
export interface MindMapChoice {
  readonly depth: number;
  /** The keys of the folded branches. */
  readonly folded: ReadonlySet<string>;
}

@Injectable({ providedIn: "root" })
export class MindMapService {
  private readonly tabs = inject(TabsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly choices = new WeakMap<object, WritableSignal<MindMapChoice>>();

  /** The choice of the mind map tab `tab`; it lives as long as that object. */
  choiceOf(tab: object): WritableSignal<MindMapChoice> {
    let choice = this.choices.get(tab);
    if (!choice) {
      choice = signal<MindMapChoice>({ depth: 2, folded: new Set() });
      this.choices.set(tab, choice);
    }
    return choice;
  }

  private readonly saves = new WeakMap<object, WritableSignal<number>>();

  /** Counts the requests to save the mind map of `tab`; its view writes the note. */
  saveRequestsOf(tab: object): WritableSignal<number> {
    let requests = this.saves.get(tab);
    if (!requests) {
      requests = signal(0);
      this.saves.set(tab, requests);
    }
    return requests;
  }

  /** The folders a tree is read from; none without a vault. */
  roots(): RootArg[] {
    const vault = this.workspace.vaultRoot();
    if (vault === null) return [];
    return (
      this.workspaces.searchRoots() ?? [{ path: vault, name: this.workspaces.rootName(vault) }]
    );
  }

  /** Null when `file` is no note of the vault or the workspace. */
  startOfNote(file: string | null): MindMapStart | null {
    return file === null ? null : noteStart(file, this.roots());
  }

  openNote(file: string | null): void {
    const start = this.startOfNote(file);
    if (start) this.tabs.openMindMap(start);
  }
}
