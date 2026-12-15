import {
  Component,
  DestroyRef,
  InjectionToken,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  ViewChild,
  type ElementRef,
} from "@angular/core";
import {
  HxButton,
  HxField,
  HxInput,
  HxMenu,
  HxMessage,
  HxRadio,
  HxMultiSelect,
  HxSelect,
  HxSelectButton,
  HxSkeleton,
  HxSwitch,
  HxToolbar,
  type HxMenuItem,
} from "@gravionlabs/helix-ui";

import {
  MIN_HIT_RADIUS,
  fitCamera,
  nodeAt,
  panCamera,
  screenOf,
  zoomCamera,
  type GraphCamera,
  type Size,
} from "../../core/graph/graph-camera";
import { graphColors } from "../../core/graph/graph-colors";
import { backend } from "../../core/file/backend";
import {
  byLinks,
  colorGroups,
  filterGraph,
  foldersOf,
  neighborhood,
  neighborsOf,
  tagsOf,
  type ColorBy,
  type GraphFilter,
} from "../../core/graph/graph-core";
import { GraphLayout, type GraphDimensions } from "../../core/graph/graph-layout";
import {
  nodeKey,
  radiusOf,
  sameShape,
  type NoteGraph,
  type NoteNode,
} from "../../core/graph/graph-model";
import {
  GRAPH_RENDERER,
  WebGlUnavailableError,
  type GraphRenderer,
  type ScreenNode,
} from "../../core/graph/graph-renderer";
import { DEFAULT_CHOICE, GraphService, keptPlaces } from "../../core/graph/graph.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { isBasePath, isEpubPath, joinPath } from "../../core/markdown/paths";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { colorOptions, depthOptions, dimensionOptions, filterOptions } from "./filter-options";
import { GraphGroups, type GroupName } from "./graph-groups";

export const GRAPH_LAYOUT = new InjectionToken<() => GraphLayout>("graph layout", {
  providedIn: "root",
  factory: () => () => new GraphLayout(),
});

/** A pointer that moved further than this many pixels drags instead of clicking. */
const DRAG_THRESHOLD = 4;
const WHEEL_SPEED = 0.0015;
/** From this many pixels per layout unit the graph is zoomed in and names the best linked notes. */
export const NAME_ZOOM = 1.5;
/** At most this many names at the best linked notes in view. */
export const MAX_NAMES = 40;
/** Zoomed out, the names of this many of the best linked notes still show (#1350). */
export const HUB_NAMES = 8;
/** A note with at least this many links is a hub whose name shows at every zoom. */
export const HUB_LINKS = 3;
/** At most this many names at the hovered note and its neighbors. */
export const MAX_HOVER_NAMES = 30;
/** Room for a name below its node, in pixels; the preview opens under it. */
const NAME_HEIGHT = 20;
/** The query is sent this many milliseconds after the last key. */
export const QUERY_DEBOUNCE = 200;

/** The name of a note, placed below its node. */
interface NodeName {
  readonly key: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
}

/** The ring around the note of a local graph. */
interface Mark {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

interface Press {
  readonly id: number;
  button: number;
  x: number;
  y: number;
  dragged: boolean;
}

/** False when the system asks for reduced motion. */
const motionAllowed = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true;

/** The Graph tab: the notes of the vault and their links in 2D or 3D. */
@Component({
  selector: "app-graph",
  imports: [
    HxButton,
    HxField,
    HxInput,
    HxMenu,
    HxMessage,
    HxRadio,
    HxMultiSelect,
    HxSelect,
    HxSelectButton,
    HxSkeleton,
    HxSwitch,
    HxToolbar,
  ],
  templateUrl: "./graph.component.html",
  styleUrl: "./graph.component.css",
})
export class GraphComponent {
  protected readonly service = inject(GraphService);
  private readonly tabs = inject(TabsService);
  private readonly preview = inject(LinkPreviewService);
  private readonly createRenderer = inject(GRAPH_RENDERER);
  private readonly layout = inject(GRAPH_LAYOUT)();
  protected readonly dimensions = inject(SettingsService).graphDimensions;
  protected readonly dimensionOptions = dimensionOptions();

  protected readonly depthOptions = depthOptions();

  /** The filters and colors of this tab; the next Graph tab of the vault starts with them (#1476). */
  protected readonly choice = this.service.tabChoice(inject(CURRENT_TAB, { optional: true }) ?? {});
  protected readonly filter = computed(() => this.service.filterOf(this.choice()));
  private readonly query = computed(() => this.filter().query.trim());
  /** The keys of the notes the query found; null until the first answer. */
  private readonly matches = signal<ReadonlySet<string> | "failed" | null>(null);
  private request = 0;
  /** True while *Retry* asks again. */
  protected readonly searching = signal(false);

  /** The node of the note of the local graph; -1 for the whole graph and without that note. */
  private readonly center = computed(() => {
    const note = this.service.note();
    if (!this.choice().local || note === null) return -1;
    return (
      this.service
        .graph()
        ?.nodes.findIndex(
          (node) =>
            node.kind === "note" && node.path !== null && joinPath(node.root, node.path) === note,
        ) ?? -1
    );
  });
  /** The key of the open note in the whole graph and the local one, or null (#1348). */
  private readonly openKey = computed(() => {
    const note = this.service.note();
    if (note === null) return null;
    const node = this.service
      .graph()
      ?.nodes.find(
        (n) => n.kind === "note" && n.path !== null && joinPath(n.root, n.path) === note,
      );
    return node?.key ?? null;
  });
  private readonly centerKey = computed(
    () => this.service.graph()?.nodes[this.center()]?.key ?? null,
  );

  /** What passes the filters; `pending` while the first answer of a query is on its way. */
  private readonly filtered = computed<NoteGraph | "pending" | "failed" | "noNote" | null>(() => {
    const graph = this.service.state() === "ready" ? this.service.graph() : null;
    if (!graph) return null;
    const { local, depth } = this.choice();
    if (local && this.center() < 0) return "noNote";
    const matches = this.query() ? this.matches() : null;
    if (this.query() && matches === null) return "pending";
    if (matches === "failed") return "failed";
    const part = local ? neighborhood(graph, this.center(), depth) : graph;
    return filterGraph(part, this.filter(), matches, this.centerKey());
  });

  protected readonly colorBy = computed<ColorBy>(
    () =>
      // By folder, so a vault shows its structure without a setting (#1348); several roots by root.
      this.choice().colorBy ?? ((this.service.graph()?.roots.length ?? 0) > 1 ? "root" : "folder"),
  );
  /** *Groups*; the local graph ignores it (#1477). */
  protected readonly groups = new GraphGroups(this.service.graph, this.choice, this.colorBy);
  /** What is drawn: what passes the filters, with the groups that are not expanded as one node each. */
  private readonly displayed = computed(() => {
    const shown = this.filtered();
    return !shown || typeof shown === "string" ? shown : this.groups.collapse(shown);
  });
  protected readonly coloring = computed(() => {
    const graph = this.service.graph();
    const shown = this.displayed();
    if (!graph || !shown || typeof shown === "string") return null;
    return colorGroups(graph, shown, this.colorBy());
  });
  protected readonly folderOptions = computed(() => {
    const graph = this.service.graph();
    return filterOptions(this.filter().folder, graph ? foldersOf(graph) : []);
  });
  protected readonly hiddenOptions = computed(() =>
    this.folderOptions()
      .slice(1)
      .map((o) => o.value),
  );
  protected readonly tagOptions = computed(() => {
    const graph = this.service.graph();
    return filterOptions(this.filter().tag, graph ? tagsOf(graph) : [], (tag) => `#${tag}`);
  });
  protected readonly colorOptions = colorOptions();

  /** The node the menu was opened on. */
  private menuNote: NoteNode | null = null;
  private readonly nodeEntries: HxMenuItem[] = [
    {
      label: $localize`:Menu entry of a node of the graph@@graph.menu.open:Open`,
      command: () => void this.open(this.menuNote, false),
    },
    {
      label: $localize`:Menu entry of a node of the graph@@graph.menu.openInNewTab:Open in new tab`,
      command: () => void this.open(this.menuNote, true),
    },
  ];
  private readonly mindMapEntry: HxMenuItem = {
    label: $localize`:Menu entry of a note of the graph@@graph.menu.mindMap:Mind map from here`,
    command: () => this.openMindMap(this.menuNote),
  };
  protected readonly menuItems = signal<HxMenuItem[]>([]);

  // Decorator queries: the specs compile with JIT, which does not see signal queries.
  @ViewChild("stage", { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild("canvas", { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild("menu", { static: true }) private menu!: HxMenu;

  protected readonly names = signal<readonly NodeName[]>([]);
  protected readonly groupNames = signal<readonly GroupName[]>([]);
  protected readonly mark = signal<Mark | null>(null);
  /** The glow around the hovered node (#1351). */
  protected readonly glow = signal<Mark | null>(null);
  /** The node under the pointer. */
  private hovered: number | null = null;
  /** True when ⌘/Ctrl was held at the last move over a node. */
  private modifier = false;
  /** The nodes of `shown`, the best linked first. */
  private ranked: readonly number[] = [];

  private readonly renderer = signal<GraphRenderer | null>(null);
  /** Why there is no renderer; null while it loads and once it is there. */
  private readonly broken = signal<"unsupported" | "error" | null>(null);
  protected readonly state = computed(() => {
    const state = this.broken() ?? this.service.state();
    if (state !== "ready") return state;
    const shown = this.filtered();
    if (shown === "failed") return "queryFailed";
    if (shown === "noNote") return shown;
    return typeof shown === "object" && shown?.nodes.length === 0 ? "noMatch" : state;
  });

  /** The graph the layout runs on. */
  private shown: NoteGraph | null = null;
  /** The key of the note `shown` is the local graph of; null for the whole graph. */
  private centered: string | null = null;
  private positions: Float32Array = new Float32Array(0);
  private radii = new Float32Array(0);
  /** True once the layout reported positions of `shown`. */
  private laidOut = false;
  /** True once the layout of `shown` stood still. */
  private settled = false;
  /** Per node of `shown`: true when the layout holds it at its final place. */
  private held: readonly boolean[] = [];
  private camera: GraphCamera = { x: 0, y: 0, zoom: 1 };
  /** True after the user panned or zoomed; until then the picture follows the layout. */
  private moved = false;
  private size: Size = { width: 0, height: 0 };
  private press: Press | null = null;
  private destroyed = false;

  constructor() {
    const destroy = inject(DestroyRef);
    const stopListening = this.layout.subscribe((event) => {
      // With reduced motion the notes and the camera do not travel with the layout: only the first
      // positions of a graph and those at rest are shown.
      if (event === "rest") {
        this.settled = true;
        if (motionAllowed()) return;
      } else if (this.laidOut && !motionAllowed()) {
        return;
      }
      this.laidOut = true;
      this.positions = this.layout.positions;
      this.renderer()?.setPositions(this.positions);
      if (!this.moved) this.frame();
      this.placeNames();
    });

    effect(() => {
      this.service.key();
      untracked(() => void this.service.refresh());
    });
    // The query runs again when it or the index changed.
    effect((onCleanup) => {
      const query = this.query();
      this.service.key();
      const request = ++this.request;
      if (!query) {
        this.matches.set(null);
        return;
      }
      const timer = setTimeout(() => void this.search(query, request), QUERY_DEBOUNCE);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      const shown = this.displayed();
      const groups = this.coloring()?.groups;
      const renderer = this.renderer();
      if (!renderer || shown === "pending") return;
      untracked(() => {
        if (!shown || typeof shown === "string" || shown.nodes.length === 0) {
          this.clear();
          return;
        }
        this.draw(renderer, shown, this.centerKey());
        renderer.setGroups(groups ?? []);
      });
    });

    let resizes: ResizeObserver | undefined;
    let looks: MutationObserver | undefined;
    afterNextRender(() => {
      void this.start();
      if (typeof ResizeObserver !== "undefined") {
        resizes = new ResizeObserver(() => this.resize());
        resizes.observe(this.stage.nativeElement);
      }
      // The scheme is a class on `<html>`; themes and snippets are `<style>` elements in `<head>`.
      looks = new MutationObserver(() => this.recolor());
      looks.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style"],
      });
      looks.observe(document.head, { childList: true, subtree: true, characterData: true });
    });

    destroy.onDestroy(() => {
      this.destroyed = true;
      this.preview.close();
      this.keepPlaces();
      stopListening();
      this.layout.stop();
      resizes?.disconnect();
      looks?.disconnect();
      this.renderer()?.dispose();
    });
  }

  protected togglePanel(): void {
    this.choice.update((choice) => ({ ...choice, panel: !choice.panel }));
  }

  protected narrow(change: Partial<GraphFilter>): void {
    this.choice.update((choice) => ({ ...choice, filter: { ...choice.filter, ...change } }));
  }

  protected setLocal(local: boolean): void {
    this.choice.update((choice) => ({ ...choice, local }));
  }

  protected setDepth(depth: number): void {
    this.choice.update((choice) => ({ ...choice, depth }));
  }

  protected color(colorBy: ColorBy): void {
    this.groups.foldAll();
    this.choice.update((choice) => ({ ...choice, colorBy }));
  }

  /** Shows every group as one node, or every note again (#1477). */
  protected setGroups(groups: boolean): void {
    this.groups.foldAll();
    this.choice.update((choice) => ({ ...choice, groups }));
  }

  /** The filters and colors go back to the defaults; the panel stays open and the modes stay. */
  protected reset(): void {
    this.groups.foldAll();
    const { panel, local, depth, groups } = this.choice();
    this.choice.set({ ...DEFAULT_CHOICE, panel, local, depth, groups });
  }

  protected otherLabel(more: number): string {
    if (more === 0)
      return $localize`:Legend of the nodes without a color of their own@@graph.legend.other:Other`;
    return $localize`:Legend of the shared color when there are more groups than colors@@graph.legend.more:Other (without a color of their own\: ${more}:count:)`;
  }

  /** Asks again after a failed search; the message stays until the answer is there. */
  protected async searchAgain(): Promise<void> {
    this.searching.set(true);
    await this.search(this.query(), ++this.request);
    this.searching.set(false);
  }

  /** Asks the backend for the notes that match; the newest request wins. */
  private async search(query: string, request: number): Promise<void> {
    const roots = this.service.roots();
    try {
      const found = await backend.graphMatches(roots, query);
      if (request !== this.request) return;
      this.matches.set(new Set(found.map((m) => nodeKey(roots[m.root]?.path ?? "", m.path))));
    } catch {
      if (request !== this.request) return;
      this.matches.set("failed");
    }
  }

  protected fit(): void {
    this.moved = false;
    this.frame();
    this.placeNames();
  }

  /** Changes the dimension of the open graph; the layout goes on from where the notes are. */
  protected choose(dimensions: GraphDimensions): void {
    if (dimensions === this.dimensions()) return;
    this.dimensions.set(dimensions);
    this.press = null;
    this.unhover();
    this.moved = false;
    this.releasePlaces();
    const renderer = this.renderer();
    if (!renderer) return;
    renderer.setDimensions(dimensions, motionAllowed());
    if (this.shown) {
      this.layout.setDimensions(dimensions);
    }
    this.frame();
    this.placeNames();
  }

  protected retry(): void {
    if (this.broken() === "error") {
      this.broken.set(null);
      void this.start();
    }
    void this.service.retry();
  }

  protected down(event: PointerEvent): void {
    // The right button opens the menu; in 3D a drag with it pans.
    if (event.button !== 0 && event.button !== 2) return;
    this.press = {
      id: event.pointerId,
      button: event.button,
      x: event.clientX,
      y: event.clientY,
      dragged: false,
    };
    // A drag goes on outside the canvas.
    this.canvas.nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected move(event: PointerEvent): void {
    const press = this.press;
    if (!press) {
      this.hover(event);
      return;
    }
    if (press.id !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.dragged && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
    press.dragged = true;
    press.x = event.clientX;
    press.y = event.clientY;
    this.unhover();
    // In 3D the controls of the renderer move the camera.
    if (this.dimensions() === 3) {
      this.moved = true;
    } else if (press.button === 0) {
      this.moved = true;
      this.show(panCamera(this.camera, dx, dy));
    }
  }

  protected up(event: PointerEvent): void {
    const press = this.press;
    if (!press || press.id !== event.pointerId) return;
    this.press = null;
    if (press.dragged || !this.shown) return;
    const { x, y } = this.pointOf(event);
    const hit = this.hit(x, y);
    const note = hit === null ? null : this.shown.nodes[hit]!;
    // A menu that is open closes, or moves to the other node.
    this.menu.hide(false);
    // A click on a group shows its notes; a group has no file and no menu (#1477).
    if (note?.kind === "group") {
      if (press.button === 0) this.groups.expand(note.group!);
      return;
    }
    // An unresolved link has no file to open.
    if (!note || note.path === null) return;
    this.preview.close();
    if (press.button === 0) {
      void this.open(note, true);
    } else {
      this.menuNote = note;
      // An attachment has no mind map.
      this.menuItems.set(
        note.kind === "note" ? [...this.nodeEntries, this.mindMapEntry] : this.nodeEntries,
      );
      this.menu.showAt({ x: event.clientX, y: event.clientY }, this.canvas.nativeElement);
    }
  }

  /** The menu of the system never shows; ours opens when the button is released. */
  protected contextMenu(event: Event): void {
    event.preventDefault();
    // On macOS a click with Ctrl is a right click.
    if (this.press) this.press.button = 2;
  }

  protected cancel(): void {
    this.press = null;
  }

  protected wheel(event: WheelEvent): void {
    event.preventDefault();
    this.moved = true;
    if (this.dimensions() === 3) {
      this.unhover();
      return;
    }
    // Firefox and some mice report lines instead of pixels.
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    const { x, y } = this.pointOf(event);
    this.show(zoomCamera(this.camera, Math.exp(-delta * WHEEL_SPEED), x, y, this.size));
    // Another node may be under the pointer now.
    this.hover(event);
  }

  /** Emphasizes the node under the pointer and asks for its preview; off a node, ends both. */
  private hover(event: MouseEvent): void {
    const { x, y } = this.pointOf(event);
    const hit = this.shown ? this.hit(x, y) : null;
    if (hit === null) {
      this.unhover();
      return;
    }
    const modifier = event.metaKey || event.ctrlKey;
    const entered = hit !== this.hovered;
    if (entered) {
      this.hovered = hit;
      this.renderer()?.setEmphasis(neighborsOf(this.shown!.edges, hit));
      this.placeNames();
    }
    // Only notes have a preview.
    if (this.shown!.nodes[hit]!.kind !== "note") {
      if (entered) this.preview.leave();
      return;
    }
    // Once per node, and again when ⌘/Ctrl is pressed on it: each call restarts the preview.
    if (entered || (modifier && !this.modifier)) this.askPreview(hit, modifier);
    this.modifier = modifier;
  }

  private askPreview(index: number, modifier: boolean): void {
    const note = this.shown!.nodes[index]!;
    const at = this.screen(index);
    if (!at) return;
    const box = this.canvas.nativeElement.getBoundingClientRect();
    const anchor = {
      left: box.left + at.x,
      top: box.top + at.y - at.radius,
      bottom: box.top + at.y + at.radius + NAME_HEIGHT,
    };
    this.preview.hover(note.path!, anchor, modifier, note.root);
  }

  protected unhover(): void {
    if (this.hovered === null) return;
    this.hovered = null;
    this.modifier = false;
    this.renderer()?.setEmphasis(null);
    this.preview.leave();
    this.placeNames();
  }

  private hit(x: number, y: number): number | null {
    return this.dimensions() === 3
      ? (this.renderer()?.pick(x, y) ?? null)
      : nodeAt(this.positions, this.radii, this.camera, x, y, this.size);
  }

  private screen(index: number): ScreenNode | null {
    if (this.dimensions() === 3) return this.renderer()?.project(index) ?? null;
    return {
      ...screenOf(this.positions, index, this.camera, this.size),
      radius: Math.max(this.radii[index]! * this.camera.zoom, MIN_HIT_RADIUS),
    };
  }

  /**
   * Names the hovered node and its neighbors; without a hovered node, the best linked notes in view
   * once the graph is zoomed in.
   */
  private placeNames(): void {
    const graph = this.shown;
    const names: NodeName[] = [];
    const groupNames: GroupName[] = [];
    if (graph && this.laidOut) {
      let wanted: readonly number[] = [];
      let most = MAX_NAMES;
      if (this.hovered !== null) {
        const [node, ...neighbors] = neighborsOf(graph.edges, this.hovered).nodes;
        wanted = [node!, ...byLinks(graph.nodes, neighbors)];
        most = MAX_HOVER_NAMES;
      } else {
        const zoom = this.dimensions() === 3 ? (this.renderer()?.scale() ?? 0) : this.camera.zoom;
        if (zoom >= NAME_ZOOM) wanted = this.ranked;
        else {
          // Zoomed out the hubs keep their names, so the picture still says what it shows.
          wanted = this.ranked
            .slice(0, HUB_NAMES)
            .filter((index) => graph.nodes[index]!.links >= HUB_LINKS);
        }
      }
      const { width, height } = this.size;
      // A group always shows its name, beyond the limit (#1477).
      const groups = graph.nodes.flatMap((node, index) => (node.kind === "group" ? [index] : []));
      for (const index of [...groups, ...wanted]) {
        if (names.length === most + groups.length) break;
        const at = this.screen(index);
        if (!at || at.x < 0 || at.y < 0 || at.x > width || at.y > height) continue;
        const { key, title } = graph.nodes[index]!;
        if (!names.some((name) => name.key === key))
          names.push({ key, title, x: at.x, y: at.y + at.radius });
      }
      groupNames.push(...this.groups.names(graph, (index) => this.screen(index), this.size));
    }
    if (names.length > 0 || this.names().length > 0) this.names.set(names);
    if (groupNames.length > 0 || this.groupNames().length > 0) this.groupNames.set(groupNames);
    this.placeMark();
  }

  private placeMark(): void {
    const open = this.openKey();
    const index =
      open === null || !this.laidOut
        ? -1
        : (this.shown?.nodes.findIndex((node) => node.key === open) ?? -1);
    const at = index < 0 ? null : this.screen(index);
    this.mark.set(at && { x: at.x, y: at.y, radius: at.radius });
    const over = this.hovered === null || !this.laidOut ? null : this.screen(this.hovered);
    this.glow.set(over && { x: over.x, y: over.y, radius: over.radius });
  }

  private pointOf(event: MouseEvent): { x: number; y: number } {
    const box = this.canvas.nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private async open(note: NoteNode | null, newTab: boolean): Promise<void> {
    if (!note || note.path === null) return;
    const path = joinPath(note.root, note.path);
    try {
      // An attachment opens as in the file tree.
      if (isEpubPath(path)) await this.tabs.openEpub(path);
      else if (isBasePath(path)) this.tabs.openBase(path);
      else if (newTab) await this.tabs.openInNewTab(path);
      else await this.tabs.openPreview(path);
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }

  private openMindMap(note: NoteNode | null): void {
    if (!note || note.path === null) return;
    this.tabs.openMindMap({ note: { root: note.root, path: note.path } });
  }

  private async start(): Promise<void> {
    try {
      const renderer = await this.createRenderer(this.canvas.nativeElement);
      // The tab may have been closed while three.js was loading.
      if (this.destroyed) {
        renderer.dispose();
        return;
      }
      renderer.setColors(graphColors(this.stage.nativeElement));
      renderer.onViewChange(() => this.placeNames());
      renderer.setDimensions(this.dimensions(), motionAllowed());
      this.renderer.set(renderer);
      this.resize();
    } catch (err) {
      this.broken.set(err instanceof WebGlUnavailableError ? "unsupported" : "error");
    }
  }

  /** Lays `graph` out and draws it; notes that were shown before keep their place. */
  private draw(renderer: GraphRenderer, graph: NoteGraph, center: string | null): void {
    if (this.shown && sameShape(this.shown, graph)) {
      this.shown = graph;
      this.centered = center;
      this.placeNames();
      return;
    }
    // The indices of the nodes change.
    this.unhover();
    this.keepPlaces();
    const places = center === null ? this.service.places : this.service.localPlaces;
    const dimensions = this.dimensions();
    // A local graph of another note is framed anew; the whole graph returns to where it was left.
    if (!this.shown || center !== this.centered) {
      this.moved = false;
      if (center === null && dimensions === 2 && places?.camera) {
        this.moved = true;
        this.camera = places.camera;
      } else if (center === null && dimensions === 3 && places?.view) {
        this.moved = true;
        renderer.setView(places.view);
      }
    }
    this.centered = center;
    const final = places?.dimensions === dimensions ? places.final : null;
    const held = graph.nodes.map((node) => final?.has(node.key) ?? false);
    const placed = new Float32Array(graph.nodes.length * 3).fill(NaN);
    graph.nodes.forEach((node, i) => {
      const at = places?.positions.get(node.key);
      if (at) placed.set(at, i * 3);
    });
    // Notes of an expanded group start at its node, a folded group at the mean of its notes (#1477).
    const previous = this.laidOut && center === null ? this.shown : null;
    for (const [i, at] of this.groups.draw(previous, this.positions, graph)) {
      placed.set(at, i * 3);
      held[i] = false;
    }
    this.held = held;
    this.shown = graph;
    this.ranked = byLinks(graph.nodes);
    this.laidOut = false;
    this.settled = false;
    this.radii = Float32Array.from(graph.nodes, radiusOf);
    this.positions = placed.map((value) => (Number.isNaN(value) ? 0 : value));
    renderer.setGraph(
      this.radii,
      graph.edges,
      graph.nodes.map((node) => node.kind),
    );
    renderer.setPositions(this.positions);
    if (dimensions === 2) renderer.setCamera(this.camera);
    this.layout.start(graph.nodes.length, graph.edges, dimensions, {
      positions: placed,
      fixed: this.held,
    });
    this.placeNames();
  }

  /** Nothing to show: no layout runs. */
  private clear(): void {
    this.unhover();
    this.keepPlaces();
    this.layout.stop();
    this.shown = null;
    this.placeNames();
  }

  private keepPlaces(): void {
    const graph = this.shown;
    if (!graph || !this.laidOut) return;
    const dimensions = this.dimensions();
    const slot = this.centered === null ? "places" : "localPlaces";
    const places = this.service[slot];
    const final = new Set(places?.dimensions === dimensions ? places.final : []);
    graph.nodes.forEach((node, i) => {
      if (this.settled || this.held[i]) final.add(node.key);
      else final.delete(node.key);
    });
    this.service[slot] = keptPlaces(places, graph, this.positions, {
      final,
      dimensions,
      camera: this.moved && dimensions === 2 ? this.camera : null,
      view: this.moved ? (this.renderer()?.view() ?? null) : null,
    });
  }

  /** The layout starts over: no place is final any more, also not that of a hidden node. */
  private releasePlaces(): void {
    this.settled = false;
    this.held = [];
    for (const slot of ["places", "localPlaces"] as const) {
      const places = this.service[slot];
      if (places) this.service[slot] = { ...places, final: new Set() };
    }
  }

  /** Shows every node. */
  private frame(): void {
    if (this.dimensions() === 3) this.renderer()?.fitView();
    else this.show(fitCamera(this.positions, this.size));
  }

  private show(camera: GraphCamera): void {
    this.camera = camera;
    this.renderer()?.setCamera(camera);
    this.placeNames();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.stage.nativeElement;
    this.size = { width, height };
    this.renderer()?.resize(this.size, window.devicePixelRatio || 1);
    if (!this.moved) this.frame();
    this.placeNames();
  }

  private recolor(): void {
    this.renderer()?.setColors(graphColors(this.stage.nativeElement));
  }
}
