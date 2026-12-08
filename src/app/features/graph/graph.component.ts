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
  HxMenu,
  HxMessage,
  HxSelectButton,
  HxSkeleton,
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
import { byLinks, neighborsOf } from "../../core/graph/graph-core";
import { GraphLayout, type GraphDimensions } from "../../core/graph/graph-layout";
import { nodeRadius, sameShape, type NoteGraph, type NoteNode } from "../../core/graph/graph-model";
import {
  GRAPH_RENDERER,
  WebGlUnavailableError,
  type GraphRenderer,
  type ScreenNode,
} from "../../core/graph/graph-renderer";
import { GraphService } from "../../core/graph/graph.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { joinPath } from "../../core/markdown/paths";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { TabsService } from "../../core/tabs/tabs.service";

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
/** At most this many names at the hovered note and its neighbors. */
export const MAX_HOVER_NAMES = 30;
/** Room for a name below its node, in pixels; the preview opens under it. */
const NAME_HEIGHT = 20;

/** The name of a note, placed below its node. */
interface NodeName {
  readonly key: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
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

/** The Graph tab: all notes of the vault and their links in 2D or 3D. */
@Component({
  selector: "app-graph",
  imports: [HxButton, HxMenu, HxMessage, HxSelectButton, HxSkeleton],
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
  protected readonly dimensionOptions = [
    { label: $localize`:Option that draws the graph flat@@graph.dimensions.flat:2D`, value: 2 },
    {
      label: $localize`:Option that draws the graph in space@@graph.dimensions.space:3D`,
      value: 3,
    },
  ];

  /** The note the menu was opened on. */
  private menuNote: NoteNode | null = null;
  protected readonly menuItems: HxMenuItem[] = [
    {
      label: $localize`:Menu entry of a node of the graph@@graph.menu.open:Open`,
      command: () => void this.open(this.menuNote, false),
    },
    {
      label: $localize`:Menu entry of a node of the graph@@graph.menu.openInNewTab:Open in new tab`,
      command: () => void this.open(this.menuNote, true),
    },
  ];

  // Decorator queries: the specs compile with JIT, which does not see signal queries.
  @ViewChild("stage", { static: true }) private stage!: ElementRef<HTMLElement>;
  @ViewChild("canvas", { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild("menu", { static: true }) private menu!: HxMenu;

  protected readonly names = signal<readonly NodeName[]>([]);
  /** The node under the pointer. */
  private hovered: number | null = null;
  /** True when ⌘/Ctrl was held at the last move over a node. */
  private modifier = false;
  /** The nodes of `shown`, the best linked first. */
  private ranked: readonly number[] = [];

  private readonly renderer = signal<GraphRenderer | null>(null);
  /** Why there is no renderer; null while it loads and once it is there. */
  private readonly broken = signal<"unsupported" | "error" | null>(null);
  protected readonly state = computed(() => this.broken() ?? this.service.state());

  /** The graph the layout runs on. */
  private shown: NoteGraph | null = null;
  private positions: Float32Array = new Float32Array(0);
  private radii = new Float32Array(0);
  /** True once the layout reported positions of `shown`. */
  private laidOut = false;
  private settled = false;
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
    effect(() => {
      const graph = this.service.state() === "ready" ? this.service.graph() : null;
      const renderer = this.renderer();
      if (!renderer) return;
      untracked(() => (graph ? this.draw(renderer, graph) : this.clear()));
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
    const renderer = this.renderer();
    if (!renderer) return;
    renderer.setDimensions(dimensions, motionAllowed());
    if (this.shown) {
      this.settled = false;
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
    if (!note) return;
    this.preview.close();
    if (press.button === 0) {
      void this.open(note, true);
    } else {
      this.menuNote = note;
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
    this.preview.hover(note.path, anchor, modifier, note.root);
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
      }
      const { width, height } = this.size;
      for (const index of wanted) {
        if (names.length === most) break;
        const at = this.screen(index);
        if (!at || at.x < 0 || at.y < 0 || at.x > width || at.y > height) continue;
        const { key, title } = graph.nodes[index]!;
        names.push({ key, title, x: at.x, y: at.y + at.radius });
      }
    }
    if (names.length > 0 || this.names().length > 0) this.names.set(names);
  }

  private pointOf(event: MouseEvent): { x: number; y: number } {
    const box = this.canvas.nativeElement.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  private async open(note: NoteNode | null, newTab: boolean): Promise<void> {
    if (!note) return;
    const path = joinPath(note.root, note.path);
    try {
      if (newTab) await this.tabs.openInNewTab(path);
      else await this.tabs.openPreview(path);
    } catch (err) {
      this.tabs.notice.set(commandErrorMessage(err));
    }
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
  private draw(renderer: GraphRenderer, graph: NoteGraph): void {
    if (this.shown && sameShape(this.shown, graph)) {
      this.shown = graph;
      this.placeNames();
      return;
    }
    // The indices of the nodes change.
    this.unhover();
    this.keepPlaces();
    const places = this.service.places;
    const dimensions = this.dimensions();
    if (!this.shown && dimensions === 2 && places?.camera) {
      this.moved = true;
      this.camera = places.camera;
    } else if (!this.shown && dimensions === 3 && places?.view) {
      this.moved = true;
      renderer.setView(places.view);
    }
    const placed = new Float32Array(graph.nodes.length * 3).fill(NaN);
    graph.nodes.forEach((node, i) => {
      const at = places?.positions.get(node.key);
      if (at) placed.set(at, i * 3);
    });
    this.shown = graph;
    this.ranked = byLinks(graph.nodes);
    this.laidOut = false;
    this.settled = false;
    this.radii = Float32Array.from(graph.nodes, (node) => nodeRadius(node.links));
    this.positions = placed.map((value) => (Number.isNaN(value) ? 0 : value));
    renderer.setGraph(this.radii, graph.edges);
    renderer.setPositions(this.positions);
    if (dimensions === 2) renderer.setCamera(this.camera);
    this.layout.start(graph.nodes.length, graph.edges, dimensions, {
      positions: placed,
      fixed: places?.settled ?? false,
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
    this.service.places = {
      positions: new Map(
        graph.nodes.map((node, i) => [
          node.key,
          [this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!] as const,
        ]),
      ),
      settled: this.settled,
      camera: this.moved && this.dimensions() === 2 ? this.camera : null,
      view: this.moved ? (this.renderer()?.view() ?? null) : null,
    };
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
