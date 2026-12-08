import { Injectable, computed, inject, signal } from "@angular/core";

import type { RootArg } from "../file/backend";
import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import type { GraphCamera } from "./graph-camera";
import { noteGraph, type NoteGraph } from "./graph-model";
import type { GraphView } from "./graph-renderer";

/** Where the Graph tab was left, kept in memory while the vault is open. */
export interface GraphPlaces {
  /** x, y and z of each note, by its key. */
  readonly positions: ReadonlyMap<string, readonly [number, number, number]>;
  /** True when the layout stood still, so the notes can stay exactly there. */
  readonly settled: boolean;
  /** The 2D camera of the user; null while the picture follows the layout, and in 3D. */
  readonly camera: GraphCamera | null;
  /** The same for the 3D camera. */
  readonly view: GraphView | null;
}

/** The notes of the vault and their links, read from the vault index. */
@Injectable({ providedIn: "root" })
export class GraphService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);

  readonly graph = signal<NoteGraph | null>(null);
  private readonly failed = signal(false);
  private request = 0;
  private vault: string | null = null;
  places: GraphPlaces | null = null;

  /** `loading` while the index is built and during the first read. */
  readonly state = computed<"loading" | "error" | "empty" | "ready">(() => {
    const status = this.index.status().state;
    if (status === "error" || this.failed()) return "error";
    const graph = this.graph();
    if (status !== "ready" || graph === null) return "loading";
    return graph.nodes.length === 0 ? "empty" : "ready";
  });

  /** Changes whenever the graph must be read again. */
  readonly key = computed(() =>
    JSON.stringify([
      this.workspace.vaultRoot(),
      this.workspaces.searchRoots(),
      this.index.status().state,
      this.index.revision(),
      this.workspaces.indexRevision(),
    ]),
  );

  /** Reads the graph of the vault. A newer call wins over an older one still running. */
  async refresh(): Promise<void> {
    const request = ++this.request;
    const vault = this.workspace.vaultRoot();
    if (vault !== this.vault) {
      this.vault = vault;
      this.graph.set(null);
      this.places = null;
    }
    if (vault === null || this.index.status().state !== "ready") {
      this.failed.set(false);
      return;
    }
    const roots: RootArg[] = this.workspaces.searchRoots() ?? [
      { path: vault, name: this.workspaces.rootName(vault) },
    ];
    try {
      const found = await backend.vaultGraph(roots);
      if (request !== this.request) return;
      this.graph.set(noteGraph(found));
      this.failed.set(false);
    } catch {
      if (request !== this.request) return;
      this.graph.set(null);
      this.failed.set(true);
    }
  }

  /** Reads again after an error; a failed index is built again. */
  async retry(): Promise<void> {
    this.failed.set(false);
    const vault = this.workspace.vaultRoot();
    if (vault !== null && this.index.status().state === "error") {
      // The new status events change `key`, which reads the graph.
      await backend.indexStart(vault).catch(() => this.failed.set(true));
      return;
    }
    await this.refresh();
  }
}
