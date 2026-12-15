import { Injectable, computed, inject, signal, type WritableSignal } from "@angular/core";

import type { RootArg } from "../file/backend";
import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import type { GraphCamera } from "./graph-camera";
import { DEFAULT_FILTER, orphansByDefault, type ColorBy, type GraphFilter } from "./graph-core";
import type { GraphDimensions } from "./graph-layout";
import { noteGraph, type NoteGraph } from "./graph-model";
import type { GraphView } from "./graph-renderer";
import { LocalNoteService } from "./local-note.service";

/** Where the Graph tab was left, kept in memory while the vault is open. */
export interface GraphPlaces {
  /** x, y and z of each note, by its key. */
  readonly positions: ReadonlyMap<string, readonly [number, number, number]>;
  /** The keys of the notes whose place stood still, so they can stay exactly there. */
  readonly final: ReadonlySet<string>;
  /** The dimensions the places of `final` were laid out in. */
  readonly dimensions: GraphDimensions;
  /** The 2D camera of the user; null while the picture follows the layout, and in 3D. */
  readonly camera: GraphCamera | null;
  /** The same for the 3D camera. */
  readonly view: GraphView | null;
}

/** What the user chose in the filter panel of a Graph tab. */
export interface GraphChoice {
  readonly filter: GraphFilter;
  /** Null for the default: by root with several roots, else none. */
  readonly colorBy: ColorBy | null;
  /** True while the filter panel is open. */
  readonly panel: boolean;
  /** True while only the neighborhood of the active note shows. */
  readonly local: boolean;
  /** How many links away from that note the local graph goes. */
  readonly depth: number;
}

export const DEFAULT_CHOICE: GraphChoice = {
  filter: DEFAULT_FILTER,
  colorBy: null,
  panel: false,
  local: false,
  depth: 1,
};

/** The notes of the vault and their links, read from the vault index. */
@Injectable({ providedIn: "root" })
export class GraphService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);

  /** The note of a local graph; followed from the first use of this service on. */
  readonly note = inject(LocalNoteService).path.asReadonly();

  readonly graph = signal<NoteGraph | null>(null);
  private readonly failed = signal(false);
  private request = 0;
  private vault: string | null = null;
  places: GraphPlaces | null = null;
  /** The same for the local graph, so it does not move the notes of the whole one. */
  localPlaces: GraphPlaces | null = null;
  private readonly choices = new WeakMap<object, WritableSignal<GraphChoice>>();

  /** The choice of the Graph tab `tab`; it lives as long as that object. */
  choiceOf(tab: object): WritableSignal<GraphChoice> {
    let choice = this.choices.get(tab);
    if (!choice) {
      choice = signal(DEFAULT_CHOICE);
      this.choices.set(tab, choice);
    }
    return choice;
  }

  /** The filter of `choice`, with *Orphans* at the default of this vault until the user chooses it. */
  filterOf(choice: GraphChoice): GraphFilter {
    const { filter } = choice;
    if (filter.orphans !== undefined) return filter;
    const notes = this.graph()?.nodes.filter((node) => node.kind === "note").length ?? 0;
    return { ...filter, orphans: orphansByDefault(notes) };
  }

  /** Puts the Graph tab `tab` into local mode. */
  showLocal(tab: object): void {
    this.choiceOf(tab).update((choice) => ({ ...choice, local: true }));
  }

  /** The folders the graph is read from; none without a vault. */
  roots(): RootArg[] {
    const vault = this.workspace.vaultRoot();
    if (vault === null) return [];
    return (
      this.workspaces.searchRoots() ?? [{ path: vault, name: this.workspaces.rootName(vault) }]
    );
  }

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
      this.localPlaces = null;
    }
    if (vault === null || this.index.status().state !== "ready") {
      this.failed.set(false);
      return;
    }
    try {
      const found = await backend.vaultGraph(this.roots());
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
