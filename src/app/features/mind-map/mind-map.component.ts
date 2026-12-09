import { Component, ElementRef, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxMessage, HxSelect, HxSkeleton, HxToolbar } from "@gravionlabs/helix-ui";

import { backend } from "../../core/file/backend";
import type { MindMap } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { IndexService } from "../../core/index/index.service";
import { joinPath } from "../../core/markdown/paths";
import {
  COLUMN_GAP,
  NODE_HEIGHT,
  NODE_WIDTH,
  layoutMindMap,
  type PlacedNode,
} from "../../core/mind-map/mind-map-layout";
import { MindMapNoteService } from "../../core/mind-map/mind-map-note.service";
import { startName } from "../../core/mind-map/mind-map-start";
import { DEPTHS, MindMapService } from "../../core/mind-map/mind-map.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";

/** Longer labels are cut; only a cut one has a tooltip, with the whole label. */
const MAX_LABEL = 26;
/** Room around the tree, for the focus ring and the fold marks. */
const MARGIN = 24;

/** The tree of a note or a search (#1234), drawn as SVG from left to right. */
@Component({
  selector: "app-mind-map",
  imports: [HxButton, HxMessage, HxSelect, HxSkeleton, HxToolbar],
  templateUrl: "./mind-map.component.html",
  styleUrl: "./mind-map.component.css",
})
export class MindMapComponent {
  private readonly service = inject(MindMapService);
  private readonly tabs = inject(TabsService);
  private readonly notes = inject(MindMapNoteService);
  private readonly index = inject(IndexService);
  private readonly workspace = inject(WorkspaceService);
  private readonly workspaces = inject(WorkspacesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly tab = inject(CURRENT_TAB);

  protected readonly nodeWidth = NODE_WIDTH;
  protected readonly nodeHeight = NODE_HEIGHT;
  protected readonly margin = MARGIN;
  protected readonly foldOffset = COLUMN_GAP / 4;
  protected readonly depthOptions = DEPTHS.map((value) => ({
    value,
    label: $localize`:Option of the depth choice of a mind map@@mindMap.depth.option:Depth ${value}:depth:`,
  }));
  protected readonly choice = this.service.choiceOf(this.tab);
  private readonly depth = computed(() => this.choice().depth);

  /** The last answer; null before the first one and after a failed read. */
  private readonly map = signal<MindMap | null>(null);
  private readonly failed = signal(false);
  private request = 0;

  protected readonly state = computed<"loading" | "error" | "empty" | "ready">(() => {
    const status = this.index.status().state;
    if (status === "error" || this.failed()) return "error";
    const map = this.map();
    if (status !== "ready" || map === null) return "loading";
    return map.root.children.length === 0 ? "empty" : "ready";
  });
  protected readonly ofQuery = computed(() => "query" in (this.tab.mindMap() ?? {}));
  protected readonly truncated = computed(() => this.map()?.truncated === true);
  protected readonly layout = computed(() => {
    const map = this.map();
    return map ? layoutMindMap(map.root, this.choice().folded) : null;
  });

  /** The key of the node that is the tab stop of the tree. */
  private readonly focused = signal("");
  protected readonly tabStop = computed(() => {
    const key = this.focused();
    return this.layout()?.nodes.some((n) => n.key === key) ? key : "";
  });

  /** The key of the hovered node whose label the edge of the node clips. */
  private readonly clipped = signal<string | null>(null);

  /** Changes whenever the tree must be read again. */
  private readonly key = computed(() =>
    JSON.stringify([
      this.tab.mindMap(),
      this.depth(),
      this.workspace.vaultRoot(),
      this.workspaces.searchRoots(),
      this.index.status().state,
      this.index.revision(),
      this.workspaces.indexRevision(),
    ]),
  );

  constructor() {
    effect(() => {
      this.key();
      untracked(() => void this.read());
    });
    // The command *Save mind map as note* asks the view of the tab.
    const requests = this.service.saveRequestsOf(this.tab);
    let seen = untracked(requests);
    effect(() => {
      const count = requests();
      if (count === seen) return;
      seen = count;
      untracked(() => void this.save());
    });
  }

  /** Reads the tree. A newer call wins over an older one still running. */
  private async read(): Promise<void> {
    const request = ++this.request;
    const start = this.tab.mindMap();
    this.failed.set(false);
    if (!start || this.index.status().state !== "ready") return;
    try {
      const map = await backend.mindMap(this.service.roots(), start, this.depth());
      if (request === this.request) this.map.set(map);
    } catch {
      if (request !== this.request) return;
      this.map.set(null);
      this.failed.set(true);
    }
  }

  /** Reads again after an error; a failed index is built again. */
  protected async retry(): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (vault !== null && this.index.status().state === "error") {
      // The new status events change `key`, which reads the tree.
      await backend.indexStart(vault).catch(() => this.failed.set(true));
      return;
    }
    await this.read();
  }

  protected readonly saving = signal(false);

  /** Writes the tree, folded branches included, into a new note. */
  protected async save(): Promise<void> {
    const start = this.tab.mindMap();
    const map = this.map();
    if (this.state() !== "ready" || !start || !map || this.saving()) return;
    this.saving.set(true);
    try {
      await this.notes.save(startName(start), map.root);
    } finally {
      this.saving.set(false);
    }
  }

  protected setDepth(depth: number): void {
    this.choice.update((choice) => ({ ...choice, depth }));
  }

  protected short(label: string): string {
    const letters = Array.from(label);
    return letters.length > MAX_LABEL ? `${letters.slice(0, MAX_LABEL - 1).join("")}…` : label;
  }

  protected isCut(placed: PlacedNode): boolean {
    const { label } = placed.node;
    return this.short(label) !== label || this.clipped() === placed.key;
  }

  /** Wide letters can pass the edge before the label is long enough to be shortened. */
  protected onPointerEnter(placed: PlacedNode, event: Event): void {
    const text = (event.currentTarget as Element).querySelector<SVGTextElement>("text");
    // The text starts 8 from the left, and the clip ends 8 before the right edge.
    const clipped = (text?.getComputedTextLength?.() ?? 0) > NODE_WIDTH - 16;
    this.clipped.set(clipped ? placed.key : null);
  }

  /** The line from the parent of `child` to it. */
  protected edge(parent: PlacedNode, child: PlacedNode): string {
    const x = parent.x + NODE_WIDTH;
    const y = parent.y + NODE_HEIGHT / 2;
    const to = child.y + NODE_HEIGHT / 2;
    const middle = x + COLUMN_GAP / 2;
    return `M${x} ${y}C${middle} ${y} ${middle} ${to} ${child.x} ${to}`;
  }

  protected toggle(placed: PlacedNode, event?: Event): void {
    event?.stopPropagation();
    if (!placed.hasChildren) return;
    this.focused.set(placed.key);
    const folded = new Set(this.choice().folded);
    if (!folded.delete(placed.key)) folded.add(placed.key);
    this.choice.update((choice) => ({ ...choice, folded }));
  }

  /** Opens the note of a node in a new tab, at its heading; the topic of a search folds instead. */
  protected async activate(placed: PlacedNode): Promise<void> {
    this.focused.set(placed.key);
    const { rootPath, path, heading } = placed.node;
    if (rootPath === null || path === null) {
      this.toggle(placed);
      return;
    }
    try {
      await this.tabs.openInNewTab(joinPath(rootPath, path), { anchor: heading });
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  protected onFocus(placed: PlacedNode): void {
    this.focused.set(placed.key);
  }

  /** The keys of a tree: the arrows walk and fold it, Enter opens, Space folds. */
  protected onKey(event: KeyboardEvent, index: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const nodes = this.layout()!.nodes;
    const placed = nodes[index]!;
    let next: number | null = null;
    switch (event.key) {
      case "Enter":
        void this.activate(placed);
        break;
      case " ":
        this.toggle(placed);
        break;
      case "ArrowDown":
        next = index + 1;
        break;
      case "ArrowUp":
        next = index - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = nodes.length - 1;
        break;
      case "ArrowRight":
        if (placed.folded) this.toggle(placed);
        else if (placed.hasChildren) next = index + 1;
        break;
      case "ArrowLeft":
        if (placed.hasChildren && !placed.folded) this.toggle(placed);
        else next = placed.parent;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next === null || !nodes[next]) return;
    this.focused.set(nodes[next]!.key);
    this.host.nativeElement.querySelectorAll<SVGElement>('[role="treeitem"]')[next]?.focus();
  }
}
