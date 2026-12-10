// The only module that imports three.js; `graph-renderer.ts` loads it on demand.
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

import { MAX_FIT_ZOOM, MIN_HIT_RADIUS, type GraphCamera, type Size } from "./graph-camera";
import type { Emphasis } from "./graph-core";
import type { GraphDimensions, GraphEdge } from "./graph-layout-core";
import type { NoteNode } from "./graph-model";
import {
  WebGlUnavailableError,
  type GraphColors,
  type GraphRenderer,
  type GraphView,
  type ScreenNode,
} from "./graph-renderer";

const SEGMENTS = 20;
/** Above this many nodes each one is drawn with a few triangles: they are tiny, and all are drawn. */
export const MANY_NODES = 1000;
const FEW_SEGMENTS = 8;
/** No node is drawn smaller than this radius in pixels. */
const MIN_RADIUS = 1.5;
/** Vertical field of view of the 3D camera, in degrees. */
const FIELD_OF_VIEW = 50;
const NEAR = 1;
const FAR = 100_000;
/** Room around the graph after a 3D fit. */
const FIT_ROOM = 1.1;
const DAMPING = 0.15;
/** How much of its color a faded node or edge keeps over the background. */
const FADED = 0.15;
/** How much of its color a node without links keeps over the background (#1348). */
const ORPHAN = 0.5;
/** Up to this many edges they are drawn as wide lines; above it with the 1 px lines of WebGL (#1349). */
export const MANY_EDGES = 2000;
/** The width of an edge and of an emphasized one, in pixels. */
export const EDGE_WIDTH = 1.5;
export const EMPHASIS_WIDTH = 3;
/** How much of its group color the source end of an edge takes; the target end fades (#1349). */
const EDGE_TINT = 0.5;
const TARGET_FADE = 0.45;
/** How long new nodes grow in, and how long the emphasis of a hovered node fades, in ms (#1352). */
export const GROW_MS = 400;
export const FADE_MS = 150;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** The radius of the fill inside the ring of a flat node (#1351). */
export const FILL = 0.68;
/** How far the fill of a node goes from its color toward the background. */
const FILL_FADE = 0.55;

type NodeKind = NoteNode["kind"];

/** Corners of a round template moved onto the diamond (2D) or octahedron (3D) of the same size. */
function diamondOf(corners: ArrayLike<number>): Float32Array {
  const moved = new Float32Array(corners.length);
  for (let i = 0; i < corners.length; i += 3) {
    const [x, y, z] = [corners[i]!, corners[i + 1]!, corners[i + 2]!];
    // The fill of a flat node lies a little above the ring: its z is no part of the shape.
    const flatZ = Math.abs(z) < 0.1 ? 0 : z;
    const round = Math.hypot(x, y, flatZ);
    const square = Math.abs(x) + Math.abs(y) + Math.abs(flatZ);
    const scale = square === 0 ? 0 : round / square;
    moved.set([x * scale, y * scale, flatZ === 0 ? z : z * scale], i);
  }
  return moved;
}

/** A circle of radius 1 with a smaller one on top of it: the ring and the fill of a flat node. */
function ringed(segments: number): BufferGeometry {
  const ring = new CircleGeometry(1, segments);
  const fill = new CircleGeometry(FILL, segments).translate(0, 0, 0.01);
  const ringCount = ring.getAttribute("position").count;
  const corners = new Float32Array([
    ...(ring.getAttribute("position").array as Float32Array),
    ...(fill.getAttribute("position").array as Float32Array),
  ]);
  const faces = [
    ...Array.from(ring.getIndex()!.array),
    ...Array.from(fill.getIndex()!.array, (i) => i + ringCount),
  ];
  const shape = new BufferGeometry();
  shape.setAttribute("position", new BufferAttribute(corners, 3));
  shape.setIndex(faces);
  shape.userData["parts"] = new Uint8Array(corners.length / 3).fill(1, ringCount);
  ring.dispose();
  fill.dispose();
  return shape;
}

export function createThreeRenderer(canvas: HTMLCanvasElement): GraphRenderer {
  // Asked first: three.js writes an error to the console when it gets no context.
  const context = canvas.getContext("webgl2", { antialias: true });
  if (!context) throw new WebGlUnavailableError();
  return new ThreeGraphRenderer(new WebGLRenderer({ canvas, context, antialias: true }), canvas);
}

/** Any CSS color (`oklch()`, `color-mix()` …) as sRGB, by painting one pixel of it. */
function colorConverter(): (css: string, into: Color) => number {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  return (css, into) => {
    if (!context) return 1;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
    into.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
    return a / 255;
  };
}

/** An icosahedron with shared corners: 12 vertices and 20 triangles, round enough for a tiny node. */
function roundish(): BufferGeometry {
  const shape = new IcosahedronGeometry(1, 0);
  // With normals and texture places the corners of two faces differ, and none are shared.
  shape.deleteAttribute("normal");
  shape.deleteAttribute("uv");
  return mergeVertices(shape);
}

/**
 * All nodes in one geometry: a copy of `template` per node, moved, scaled and colored. Not an instanced
 * mesh: a software WebGL pays for every instance, about 45 ms a frame with 5000 nodes (#1232).
 */
class NodeMesh extends Mesh<BufferGeometry, MeshBasicMaterial | MeshLambertMaterial> {
  /** x, y, z per vertex of one node of radius 1 at the origin, round and as a diamond (#1351). */
  private corners: ArrayLike<number> = [];
  private diamond: ArrayLike<number> = [];
  /** Per vertex of the template 0 for the ring, 1 for the fill; a template without fill is all ring. */
  private parts: Uint8Array = new Uint8Array(0);
  private shapes: readonly NodeKind[] = [];

  constructor(
    template: BufferGeometry,
    material: MeshBasicMaterial | MeshLambertMaterial,
    private readonly nodes: number,
  ) {
    super(new BufferGeometry(), material);
    this.setTemplate(template);
  }

  /** Places and colors are lost; the caller sets them again. */
  setTemplate(template: BufferGeometry): void {
    this.corners = template.getAttribute("position").array;
    this.diamond = diamondOf(this.corners);
    this.parts =
      (template.userData["parts"] as Uint8Array | undefined) ??
      new Uint8Array(this.corners.length / 3);
    const faces = template.getIndex()!.array;
    const vertices = this.corners.length / 3;
    const index = new Uint32Array(faces.length * this.nodes);
    for (let node = 0; node < this.nodes; node++) {
      for (let i = 0; i < faces.length; i++) {
        index[node * faces.length + i] = faces[i]! + node * vertices;
      }
    }
    const places = new BufferAttribute(new Float32Array(this.corners.length * this.nodes), 3);
    this.geometry.dispose();
    this.geometry = new BufferGeometry();
    this.geometry.setIndex(new BufferAttribute(index, 1));
    this.geometry.setAttribute("position", places.setUsage(DynamicDrawUsage));
    this.geometry.setAttribute(
      "color",
      new BufferAttribute(new Float32Array(this.corners.length * this.nodes), 3),
    );
    // A sphere of radius 1 at the origin: the direction of a corner is its normal, for the light of 3D.
    const normals = new Float32Array(this.corners.length * this.nodes);
    for (let node = 0; node < this.nodes; node++)
      normals.set(this.corners, node * this.corners.length);
    this.geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  }

  /** The shape per node: a diamond for an attachment, else round. */
  setShapes(kinds: readonly NodeKind[]): void {
    this.shapes = kinds;
  }

  /** Takes the scale and the translation of `matrix`; a node is never turned. */
  setMatrixAt(node: number, { elements }: Matrix4): void {
    const places = this.geometry.getAttribute("position") as BufferAttribute;
    const first = node * this.corners.length;
    const corners = this.shapes[node] === "attachment" ? this.diamond : this.corners;
    for (let i = 0; i < corners.length; i += 3) {
      places.array[first + i] = corners[i]! * elements[0]! + elements[12]!;
      places.array[first + i + 1] = corners[i + 1]! * elements[5]! + elements[13]!;
      places.array[first + i + 2] = corners[i + 2]! * elements[10]! + elements[14]!;
    }
    places.needsUpdate = true;
  }

  /** The ring in `ring`, the fill (if the template has one) in `fill`. */
  setColorAt(node: number, ring: Color, fill: Color = ring): void {
    const colors = this.geometry.getAttribute("color") as BufferAttribute;
    const vertices = this.corners.length / 3;
    for (let i = 0; i < vertices; i++) {
      const { r, g, b } = this.parts[i] ? fill : ring;
      colors.setXYZ(node * vertices + i, r, g, b);
    }
    colors.needsUpdate = true;
  }

  getColorAt(node: number, into: Color): Color {
    const colors = this.geometry.getAttribute("color") as BufferAttribute;
    return into.fromBufferAttribute(colors, (node * this.corners.length) / 3);
  }
}

/** One mesh for all nodes and one `LineSegments` for all edges: two draw calls. */
class ThreeGraphRenderer implements GraphRenderer {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  private readonly perspective = new PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR, FAR);
  /** A ring and a fill (#1351); many nodes are tiny and plain. */
  private readonly circle = ringed(SEGMENTS);
  /** Without light a sphere looks like a disc from every side. */
  private readonly sphere = new SphereGeometry(1, SEGMENTS, SEGMENTS / 2);
  private readonly roughCircle = new CircleGeometry(1, FEW_SEGMENTS);
  private readonly roughSphere = roundish();
  private dimensions: GraphDimensions = 2;
  /** Only in 3D: in 2D the canvas has no listeners of three.js. */
  private controls: OrbitControls | null = null;
  private readonly nodeMaterial = new MeshBasicMaterial({ vertexColors: true });
  /** 3D: lit, so a sphere looks round (#1351). */
  private readonly litMaterial = new MeshLambertMaterial({ vertexColors: true });
  private kinds: readonly NodeKind[] = [];
  /** False with reduced motion: then nothing grows or fades (#1352). */
  private animate = false;
  /** How far the nodes have grown in, 0 to 1. */
  private grow = 1;
  /** How strong the emphasis is, 0 to 1; it fades in and out. */
  private mix = 1;
  private readonly tweens = new Map<string, number>();
  private readonly edgeGeometry = new BufferGeometry();
  private readonly edgeMaterial = new LineBasicMaterial({ vertexColors: true });
  /** The edges as wide lines while there are not too many (#1349). */
  private readonly wideGeometry = new LineSegmentsGeometry();
  private readonly wideMaterial = new LineMaterial({ vertexColors: true, linewidth: EDGE_WIDTH });
  private readonly wideLines = new LineSegments2(this.wideGeometry, this.wideMaterial);
  /** The edges of the emphasis, wide and in the accent color, over the others. */
  private readonly strongGeometry = new LineSegmentsGeometry();
  private readonly strongMaterial = new LineMaterial({ linewidth: EMPHASIS_WIDTH });
  private readonly strongLines = new LineSegments2(this.strongGeometry, this.strongMaterial);
  private readonly accent = new Color();
  /** The materials are white: nodes and edges have these colors one by one, so some can fade. */
  private readonly nodeColor = new Color();
  private readonly edgeColor = new Color();
  private emphasis: Emphasis | null = null;
  private groupColors: Color[] = [];
  private groups: readonly number[] = [];
  /** Per node true when no edge touches it. */
  private orphans: boolean[] = [];
  private viewChanged: () => void = () => undefined;
  private readonly lines = new LineSegments(this.edgeGeometry, this.edgeMaterial);
  private readonly background = new Color();
  private readonly convert = colorConverter();
  private readonly matrix = new Matrix4();
  private nodes: NodeMesh | null = null;
  private radii: Float32Array = new Float32Array(0);
  private positions = new Float32Array(0);
  private edges: readonly GraphEdge[] = [];
  private flatCamera: GraphCamera = { x: 0, y: 0, zoom: 1 };
  private size: Size = { width: 0, height: 0 };
  private frame = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.camera.position.z = 10;
    this.scene.background = this.background;
    this.lines.frustumCulled = false;
    this.scene.add(this.lines);
    for (const wide of [this.wideLines, this.strongLines]) {
      wide.frustumCulled = false;
      wide.visible = false;
      this.scene.add(wide);
    }
    // Over the edges, under the circles.
    this.strongLines.renderOrder = 0.5;
    // The light of the 3D spheres comes from the camera; the flat material ignores it.
    this.scene.add(new AmbientLight(0xffffff, 2));
    const light = new DirectionalLight(0xffffff, 1.2);
    light.position.set(0, 0, 1);
    this.perspective.add(light);
    this.scene.add(this.perspective);
  }

  setGraph(
    radii: Float32Array,
    edges: readonly GraphEdge[],
    kinds: readonly NodeKind[] = [],
  ): void {
    this.radii = radii;
    this.kinds = kinds;
    this.edges = edges;
    this.emphasis = null;
    this.groups = [];
    this.orphans = Array.from({ length: radii.length }, () => true);
    for (const { source, target } of edges) {
      this.orphans[source] = false;
      this.orphans[target] = false;
    }
    this.positions = new Float32Array(radii.length * 3);
    this.removeNodes();
    this.nodes = new NodeMesh(this.shape(), this.material(), radii.length);
    this.nodes.setShapes(kinds);
    this.nodes.frustumCulled = false;
    // The circles are drawn over the ends of their lines.
    this.nodes.renderOrder = 1;
    this.scene.add(this.nodes);
    const ends = new BufferAttribute(new Float32Array(edges.length * 6), 3);
    this.edgeGeometry.dispose();
    this.edgeGeometry.setAttribute("position", ends.setUsage(DynamicDrawUsage));
    const tints = new BufferAttribute(new Float32Array(edges.length * 6), 3);
    this.edgeGeometry.setAttribute("color", tints);
    const wide = edges.length > 0 && edges.length <= MANY_EDGES;
    this.wideLines.visible = wide;
    this.lines.visible = !wide;
    this.paint();
    this.placeNodes();
    this.placeEdges();
    if (this.animate && radii.length > 0) {
      this.grow = 0;
      this.tween("grow", GROW_MS, 0, 1, (value) => {
        this.grow = value;
        this.placeNodes();
      });
    }
  }

  setPositions(positions: Float32Array): void {
    this.positions.set(positions.subarray(0, this.positions.length));
    this.placeNodes();
    this.placeEdges();
  }

  setDimensions(dimensions: GraphDimensions, animate: boolean): void {
    this.animate = animate;
    this.removeControls();
    this.dimensions = dimensions;
    if (dimensions === 3) {
      // From the front, so the first picture matches the flat one.
      this.perspective.position.set(0, 0, 500);
      this.controls = new OrbitControls(this.perspective, this.canvas);
      this.controls.enableDamping = animate;
      this.controls.dampingFactor = DAMPING;
      this.controls.minDistance = 10;
      this.controls.maxDistance = FAR / 2;
      this.controls.addEventListener("change", () => {
        this.draw();
        this.viewChanged();
      });
    }
    if (this.nodes) {
      this.nodes.setTemplate(this.shape());
      this.nodes.material = this.material();
    }
    this.paint();
    this.placeNodes();
    this.placeEdges();
  }

  fitView(): void {
    if (!this.controls || this.radii.length === 0) return;
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    const point = new Vector3();
    for (let i = 0; i < this.radii.length; i++) {
      point.fromArray(this.positions, i * 3);
      low.min(point);
      high.max(point);
    }
    const center = low.add(high).multiplyScalar(0.5);
    let radius = 0;
    for (let i = 0; i < this.radii.length; i++) {
      point.fromArray(this.positions, i * 3);
      radius = Math.max(radius, point.distanceTo(center) + this.radii[i]!);
    }
    // The narrower side of the picture decides how far the camera has to be.
    const half = Math.atan(this.tangent() * Math.min(this.perspective.aspect, 1));
    const direction = this.perspective.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(center);
    // Like the 2D fit, a few notes are not blown up.
    const closest = this.size.height / 2 / (this.tangent() * MAX_FIT_ZOOM);
    const distance = Math.max((radius * FIT_ROOM) / Math.sin(half), closest);
    this.perspective.position.copy(center).addScaledVector(direction, distance);
    this.controls.update();
    this.draw();
  }

  view(): GraphView | null {
    if (!this.controls) return null;
    return {
      position: this.perspective.position.toArray(),
      target: this.controls.target.toArray(),
    };
  }

  setView({ position, target }: GraphView): void {
    if (!this.controls) return;
    this.perspective.position.fromArray(position);
    this.controls.target.fromArray(target);
    this.controls.update();
    this.draw();
  }

  pick(x: number, y: number): number | null {
    if (this.dimensions !== 3) return null;
    this.perspective.updateMatrixWorld();
    let found: number | null = null;
    let nearest = Infinity;
    for (let i = 0; i < this.radii.length; i++) {
      const at = this.screen(i);
      if (!at || at.depth >= nearest) continue;
      if (Math.hypot(at.x - x, at.y - y) > Math.max(at.radius, MIN_HIT_RADIUS)) continue;
      found = i;
      nearest = at.depth;
    }
    return found;
  }

  project(node: number): ScreenNode | null {
    if (this.dimensions !== 3 || node >= this.radii.length) return null;
    this.perspective.updateMatrixWorld();
    return this.screen(node);
  }

  scale(): number {
    if (!this.controls) return this.flatCamera.zoom;
    const distance = this.perspective.position.distanceTo(this.controls.target);
    return this.size.height / 2 / (this.tangent() * distance);
  }

  onViewChange(listener: () => void): void {
    this.viewChanged = listener;
  }

  setEmphasis(emphasis: Emphasis | null): void {
    const before = this.emphasis;
    if (!this.animate || (!emphasis && !before)) {
      this.stop("mix");
      this.emphasis = emphasis;
      this.mix = 1;
      this.paint();
      this.draw();
      return;
    }
    const fade = (value: number) => {
      this.mix = value;
      this.paint();
      this.draw();
    };
    if (emphasis) {
      // From one node to the next the emphasis stays; from nothing it fades in.
      this.emphasis = emphasis;
      this.tween("mix", FADE_MS, before ? this.mix : 0, 1, fade);
    } else {
      // The old emphasis fades out and is dropped at the end.
      this.tween("mix", FADE_MS, this.mix, 0, fade, () => {
        this.emphasis = null;
        this.mix = 1;
        this.paint();
        this.draw();
      });
    }
  }

  setCamera(camera: GraphCamera): void {
    const scaled = camera.zoom !== this.flatCamera.zoom;
    this.flatCamera = camera;
    this.projectFlat();
    if (scaled) this.placeNodes();
    else this.draw();
  }

  setColors(colors: GraphColors): void {
    this.convert(colors.background, this.background);
    for (const [css, color, material] of [
      [colors.node, this.nodeColor, this.nodeMaterial],
      [colors.edge, this.edgeColor, this.edgeMaterial],
    ] as const) {
      material.opacity = this.convert(css, color);
      material.transparent = material.opacity < 1;
      material.needsUpdate = true;
    }
    this.convert(colors.accent, this.accent);
    this.strongMaterial.color.copy(this.accent);
    this.groupColors = colors.groups.map((css) => {
      const color = new Color();
      this.convert(css, color);
      return color;
    });
    this.paint();
    this.draw();
  }

  setGroups(groups: readonly number[]): void {
    this.groups = groups;
    this.paint();
    this.draw();
  }

  resize(size: Size, pixelRatio: number): void {
    this.size = size;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(size.width, size.height, false);
    for (const material of [this.wideMaterial, this.strongMaterial]) {
      material.resolution.set(size.width, size.height);
    }
    this.projectFlat();
    this.perspective.aspect = size.width / size.height || 1;
    this.perspective.updateProjectionMatrix();
    this.draw();
  }

  dispose(): void {
    for (const name of this.tweens.keys()) this.stop(name);
    this.removeControls();
    cancelAnimationFrame(this.frame);
    this.removeNodes();
    this.circle.dispose();
    this.sphere.dispose();
    this.roughCircle.dispose();
    this.roughSphere.dispose();
    this.nodeMaterial.dispose();
    this.litMaterial.dispose();
    this.edgeGeometry.dispose();
    this.edgeMaterial.dispose();
    this.wideGeometry.dispose();
    this.wideMaterial.dispose();
    this.strongGeometry.dispose();
    this.strongMaterial.dispose();
    this.renderer.dispose();
    // Browsers keep few contexts alive; do not wait for the garbage collector.
    this.renderer.forceContextLoss();
  }

  /** Calls `step` with values from `from` to `to` over `ms`, once per frame, then `done`. */
  private tween(
    name: string,
    ms: number,
    from: number,
    to: number,
    step: (value: number) => void,
    done?: () => void,
  ): void {
    this.stop(name);
    const start = performance.now();
    // The time of the frame is read here: the argument of the callback has another origin in some hosts.
    const frame = () => {
      const t = Math.min((performance.now() - start) / ms, 1);
      step(from + (to - from) * easeOut(t));
      if (t < 1) this.tweens.set(name, requestAnimationFrame(frame));
      else {
        this.tweens.delete(name);
        done?.();
      }
    };
    step(from);
    this.tweens.set(name, requestAnimationFrame(frame));
  }

  private stop(name: string): void {
    const id = this.tweens.get(name);
    if (id !== undefined) cancelAnimationFrame(id);
    this.tweens.delete(name);
  }

  private material(): MeshBasicMaterial | MeshLambertMaterial {
    return this.dimensions === 3 ? this.litMaterial : this.nodeMaterial;
  }

  /** The geometry of one node, in the current dimension and for this many of them. */
  private shape(): BufferGeometry {
    const many = this.radii.length > MANY_NODES;
    if (this.dimensions === 3) return many ? this.roughSphere : this.sphere;
    return many ? this.roughCircle : this.circle;
  }

  private removeControls(): void {
    if (!this.controls) return;
    this.controls.dispose();
    this.controls = null;
    // OrbitControls leaves an inline cursor that would win over the stylesheet.
    this.canvas.style.cursor = "";
  }

  /** `node` as the 3D camera sees it; `updateMatrixWorld` comes first. */
  private screen(node: number): (ScreenNode & { depth: number }) | null {
    const { width, height } = this.size;
    const point = new Vector3()
      .fromArray(this.positions, node * 3)
      .applyMatrix4(this.perspective.matrixWorldInverse);
    const depth = -point.z;
    if (depth <= NEAR) return null;
    point.applyMatrix4(this.perspective.projectionMatrix);
    return {
      x: ((point.x + 1) / 2) * width,
      y: ((1 - point.y) / 2) * height,
      radius: (this.radii[node]! * height) / 2 / (this.tangent() * depth),
      depth,
    };
  }

  /** Gives every node and edge its color: faded when it is not part of the emphasis. */
  private paint(): void {
    const nodes = this.emphasis && new Set(this.emphasis.nodes);
    const edges = this.emphasis && new Set(this.emphasis.edges);
    const faded = new Color();
    const fill = new Color();
    const fadedEdge = this.background.clone().lerp(this.edgeColor, FADED);
    if (this.nodes) {
      for (let i = 0; i < this.radii.length; i++) {
        const color = this.groupColors[this.groups[i] ?? -1] ?? this.nodeColor;
        const kept = !nodes || nodes.has(i);
        const own = this.orphans[i] ? ORPHAN : 1;
        const keeps = kept ? own : own + (FADED - own) * this.mix;
        const ring = keeps === 1 ? color : faded.copy(this.background).lerp(color, keeps);
        // An unresolved link is hollow: its fill is the background.
        if (this.kinds[i] === "unresolved") fill.copy(this.background);
        else fill.copy(ring).lerp(this.background, FILL_FADE);
        this.nodes.setColorAt(i, ring, fill);
      }
    }
    const tints = this.edgeGeometry.getAttribute("color") as BufferAttribute | undefined;
    if (!tints) return;
    const from = new Color();
    const to = new Color();
    this.edges.forEach(({ source }, i) => {
      // The source end takes some of its note's color, the target end fades: the direction shows.
      const own = this.groupColors[this.groups[source] ?? -1];
      from.copy(this.edgeColor);
      if (own) from.lerp(own, EDGE_TINT);
      to.copy(from).lerp(this.background, TARGET_FADE);
      if (edges && !edges.has(i)) {
        from.lerp(fadedEdge, this.mix);
        to.lerp(fadedEdge, this.mix);
      }
      tints.setXYZ(i * 2, from.r, from.g, from.b);
      tints.setXYZ(i * 2 + 1, to.r, to.g, to.b);
    });
    tints.needsUpdate = true;
    if (this.wideLines.visible) this.wideGeometry.setColors(tints.array as Float32Array);
    this.placeStrong();
  }

  /** The wide accent lines over the edges of the emphasis (#1349). */
  private placeStrong(): void {
    const chosen = this.emphasis?.edges ?? [];
    this.strongLines.visible = chosen.length > 0;
    this.strongMaterial.opacity = this.mix;
    this.strongMaterial.transparent = this.mix < 1;
    if (!this.strongLines.visible) return;
    const ends = this.edgeGeometry.getAttribute("position") as BufferAttribute | undefined;
    if (!ends) return;
    const picked = new Float32Array(chosen.length * 6);
    chosen.forEach((edge, i) => picked.set(ends.array.subarray(edge * 6, edge * 6 + 6), i * 6));
    this.strongGeometry.setPositions(picked);
  }

  /** The tangent of half the vertical field of view. */
  private tangent(): number {
    return Math.tan((this.perspective.fov * Math.PI) / 360);
  }

  /** The z that is drawn: the flat picture has none, even before its layout has run. */
  private depthOf(node: number): number {
    return this.dimensions === 3 ? this.positions[node * 3 + 2]! : 0;
  }

  private removeNodes(): void {
    if (!this.nodes) return;
    this.scene.remove(this.nodes);
    this.nodes.geometry.dispose();
    this.nodes = null;
  }

  private projectFlat(): void {
    const { x, y, zoom } = this.flatCamera;
    const width = this.size.width / 2 / zoom;
    const height = this.size.height / 2 / zoom;
    Object.assign(this.camera, { left: -width, right: width, top: height, bottom: -height });
    this.camera.position.set(x, y, 10);
    this.camera.updateProjectionMatrix();
  }

  private placeNodes(): void {
    if (!this.nodes) return;
    const flat = this.dimensions === 2;
    const smallest = flat ? MIN_RADIUS / this.flatCamera.zoom : 0;
    for (let i = 0; i < this.radii.length; i++) {
      const radius = Math.max(this.radii[i]! * this.grow, smallest);
      this.matrix.makeScale(radius, radius, flat ? 1 : radius);
      this.matrix.setPosition(this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.depthOf(i));
      this.nodes.setMatrixAt(i, this.matrix);
    }
    this.draw();
  }

  private placeEdges(): void {
    const ends = this.edgeGeometry.getAttribute("position") as BufferAttribute | undefined;
    if (!ends) return;
    this.edges.forEach(({ source, target }, i) => {
      ends.setXYZ(
        i * 2,
        this.positions[source * 3]!,
        this.positions[source * 3 + 1]!,
        this.depthOf(source),
      );
      ends.setXYZ(
        i * 2 + 1,
        this.positions[target * 3]!,
        this.positions[target * 3 + 1]!,
        this.depthOf(target),
      );
    });
    ends.needsUpdate = true;
    if (this.wideLines.visible) {
      this.wideGeometry.setPositions(ends.array as Float32Array);
      const tints = this.edgeGeometry.getAttribute("color") as BufferAttribute;
      this.wideGeometry.setColors(tints.array as Float32Array);
    }
    this.placeStrong();
    this.draw();
  }

  /** One picture per frame, and none while nothing changes. */
  private draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // With damping this moves the camera on and asks for the next frame until it rests.
      this.controls?.update();
      this.renderer.render(this.scene, this.dimensions === 3 ? this.perspective : this.camera);
    });
  }
}
