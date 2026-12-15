import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type WritableSignal,
} from "@angular/core";

import type { RootArg } from "../file/backend";
import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import type { GraphCamera } from "./graph-camera";
import {
  filterOf as savedFilter,
  parseChoice,
  savedChoice,
  withoutMissing,
  type SavedChoice,
} from "./graph-choices";
import {
  DEFAULT_FILTER,
  foldersOf,
  orphansByDefault,
  tagsOf,
  type ColorBy,
  type GraphFilter,
} from "./graph-core";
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

/** `places` with the nodes of `graph` at `positions`; the nodes a filter hides keep the place they had. */
export function keptPlaces(
  places: GraphPlaces | null,
  graph: NoteGraph,
  positions: Float32Array,
  rest: Omit<GraphPlaces, "positions">,
): GraphPlaces {
  const at = (i: number) =>
    [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!] as const;
  return {
    ...rest,
    positions: new Map([
      ...(places?.positions ?? []),
      ...graph.nodes.map((node, i) => [node.key, at(i)] as const),
    ]),
  };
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
  /** True while every group of *Color by* shows as one node; the local graph ignores it (#1477). */
  readonly groups: boolean;
  /** True while the zoom decides which groups are expanded (#1478); only with `groups`. */
  readonly auto: boolean;
}

export const DEFAULT_CHOICE: GraphChoice = {
  filter: DEFAULT_FILTER,
  colorBy: null,
  panel: false,
  local: false,
  depth: 1,
  groups: false,
  auto: false,
};

/** How long a change of a choice waits before it is saved, so a run of changes writes the settings once. */
export const SAVE_DELAY = 500;

/** A choice of a tab and the vault it was opened in. */
interface TabChoice {
  readonly choice: WritableSignal<GraphChoice>;
  /** Null without a vault: nothing is read or saved. */
  readonly root: string | null;
}

/** The notes of the vault and their links, read from the vault index. */
@Injectable({ providedIn: "root" })
export class GraphService {
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly settings = inject(SettingsService);

  /** The note of a local graph; followed from the first use of this service on. */
  readonly note = inject(LocalNoteService).path.asReadonly();

  readonly graph = signal<NoteGraph | null>(null);
  private readonly failed = signal(false);
  private request = 0;
  private vault: string | null = null;
  places: GraphPlaces | null = null;
  /** The same for the local graph, so it does not move the notes of the whole one. */
  localPlaces: GraphPlaces | null = null;
  private readonly choices = new WeakMap<object, TabChoice>();
  /** The restored choices whose folders and tags wait for the graph of their vault. */
  private readonly unchecked = new Set<TabChoice>();
  /** The choices that wait for `SAVE_DELAY`, by vault folder. */
  private readonly saving = new Map<
    string,
    { saved: SavedChoice; timer: ReturnType<typeof setTimeout> }
  >();

  /**
   * The choice of the Graph tab `tab`; it lives as long as that object. A new one starts with the
   * saved choice of the vault open now (#1476), without the search text and with the panel closed.
   */
  choiceOf(tab: object): WritableSignal<GraphChoice> {
    let entry = this.choices.get(tab);
    if (!entry) {
      const root = untracked(() => this.workspace.vaultRoot());
      const saved = root === null ? undefined : this.savedOf(root);
      entry = { choice: signal(root === null ? DEFAULT_CHOICE : this.restoredOf(root)), root };
      this.choices.set(tab, entry);
      if (saved?.filter) {
        this.unchecked.add(entry);
        this.check();
      }
    }
    return entry.choice;
  }

  /**
   * `choiceOf(tab)` for the component of the Graph tab: every change is saved (`remember`) while
   * that component lives. Call it in the injection context of the component.
   */
  tabChoice(tab: object): WritableSignal<GraphChoice> {
    const choice = this.choiceOf(tab);
    effect(() => {
      const current = choice();
      untracked(() => this.remember(tab, current));
    });
    return choice;
  }

  /**
   * Saves the choice of the tab `tab` for the vault it was opened in, `SAVE_DELAY` after the last
   * change. A switch of vaults in between does not move it to the new one.
   */
  remember(tab: object, choice: GraphChoice): void {
    const entry = this.choices.get(tab);
    const root = entry?.root ?? null;
    if (root === null) return;
    const saved = savedChoice(choice);
    const pending = this.saving.get(root);
    if (pending) clearTimeout(pending.timer);
    else if (JSON.stringify(saved) === JSON.stringify(savedChoice(this.restoredOf(root)))) return;
    const timer = setTimeout(() => {
      this.saving.delete(root);
      this.settings.graphChoices.update((choices) => ({ ...choices, [root]: saved }));
    }, SAVE_DELAY);
    this.saving.set(root, { saved, timer });
  }

  /** The saved choice of the vault at `root`, a change still waiting first. */
  private savedOf(root: string): SavedChoice | undefined {
    const pending = this.saving.get(root);
    if (pending) return pending.saved;
    const stored = untracked(() => this.settings.graphChoices())[root];
    return stored === undefined ? undefined : parseChoice(stored);
  }

  /** The choice a new tab of the vault at `root` starts with. */
  private restoredOf(root: string): GraphChoice {
    const saved = this.savedOf(root);
    if (saved === undefined) return DEFAULT_CHOICE;
    return {
      ...DEFAULT_CHOICE,
      filter: savedFilter(saved),
      colorBy: saved.colorBy ?? null,
      local: saved.local ?? DEFAULT_CHOICE.local,
      depth: saved.depth ?? DEFAULT_CHOICE.depth,
    };
  }

  /** Drops the folders and tags of the restored choices that the graph of their vault no longer has. */
  private check(): void {
    const graph = untracked(() => this.graph());
    if (graph === null || this.unchecked.size === 0) return;
    const folders = foldersOf(graph);
    const tags = tagsOf(graph);
    for (const entry of this.unchecked) {
      // The graph of another vault says nothing about this one; it waits for its own.
      if (entry.root !== this.vault) continue;
      entry.choice.update((choice) => ({
        ...choice,
        filter: withoutMissing(choice.filter, folders, tags),
      }));
      this.unchecked.delete(entry);
    }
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
      this.check();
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
