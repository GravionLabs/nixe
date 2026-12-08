// The only module that imports three.js; `graph-renderer.ts` loads it on demand.
import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { MAX_FIT_ZOOM, MIN_HIT_RADIUS, type GraphCamera, type Size } from "./graph-camera";
import type { Emphasis } from "./graph-core";
import type { GraphDimensions, GraphEdge } from "./graph-layout-core";
import {
  WebGlUnavailableError,
  type GraphColors,
  type GraphRenderer,
  type GraphView,
  type ScreenNode,
} from "./graph-renderer";

const SEGMENTS = 20;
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

/** One instanced mesh for all nodes and one `LineSegments` for all edges: two draw calls. */
class ThreeGraphRenderer implements GraphRenderer {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  private readonly perspective = new PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR, FAR);
  private readonly circle = new CircleGeometry(1, SEGMENTS);
  /** Without light a sphere looks like a disc from every side. */
  private readonly sphere = new SphereGeometry(1, SEGMENTS, SEGMENTS / 2);
  private dimensions: GraphDimensions = 2;
  /** Only in 3D: in 2D the canvas has no listeners of three.js. */
  private controls: OrbitControls | null = null;
  private readonly nodeMaterial = new MeshBasicMaterial();
  private readonly edgeGeometry = new BufferGeometry();
  private readonly edgeMaterial = new LineBasicMaterial({ vertexColors: true });
  /** The materials are white: nodes and edges have these colors one by one, so some can fade. */
  private readonly nodeColor = new Color();
  private readonly edgeColor = new Color();
  private emphasis: Emphasis | null = null;
  private groupColors: Color[] = [];
  private groups: readonly number[] = [];
  private viewChanged: () => void = () => undefined;
  private readonly lines = new LineSegments(this.edgeGeometry, this.edgeMaterial);
  private readonly background = new Color();
  private readonly convert = colorConverter();
  private readonly matrix = new Matrix4();
  private nodes: InstancedMesh | null = null;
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
  }

  setGraph(radii: Float32Array, edges: readonly GraphEdge[]): void {
    this.radii = radii;
    this.edges = edges;
    this.emphasis = null;
    this.groups = [];
    this.positions = new Float32Array(radii.length * 3);
    this.removeNodes();
    const shape = this.dimensions === 3 ? this.sphere : this.circle;
    this.nodes = new InstancedMesh(shape, this.nodeMaterial, radii.length);
    this.nodes.instanceMatrix.setUsage(DynamicDrawUsage);
    this.nodes.frustumCulled = false;
    // The circles are drawn over the ends of their lines.
    this.nodes.renderOrder = 1;
    this.scene.add(this.nodes);
    const ends = new BufferAttribute(new Float32Array(edges.length * 6), 3);
    this.edgeGeometry.dispose();
    this.edgeGeometry.setAttribute("position", ends.setUsage(DynamicDrawUsage));
    const tints = new BufferAttribute(new Float32Array(edges.length * 6), 3);
    this.edgeGeometry.setAttribute("color", tints);
    this.paint();
    this.placeNodes();
    this.placeEdges();
  }

  setPositions(positions: Float32Array): void {
    this.positions.set(positions.subarray(0, this.positions.length));
    this.placeNodes();
    this.placeEdges();
  }

  setDimensions(dimensions: GraphDimensions, animate: boolean): void {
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
    if (this.nodes) this.nodes.geometry = dimensions === 3 ? this.sphere : this.circle;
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
    this.emphasis = emphasis;
    this.paint();
    this.draw();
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
    this.projectFlat();
    this.perspective.aspect = size.width / size.height || 1;
    this.perspective.updateProjectionMatrix();
    this.draw();
  }

  dispose(): void {
    this.removeControls();
    cancelAnimationFrame(this.frame);
    this.removeNodes();
    this.circle.dispose();
    this.sphere.dispose();
    this.nodeMaterial.dispose();
    this.edgeGeometry.dispose();
    this.edgeMaterial.dispose();
    this.renderer.dispose();
    // Browsers keep few contexts alive; do not wait for the garbage collector.
    this.renderer.forceContextLoss();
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
    const fadedEdge = this.background.clone().lerp(this.edgeColor, FADED);
    if (this.nodes) {
      for (let i = 0; i < this.radii.length; i++) {
        const color = this.groupColors[this.groups[i] ?? -1] ?? this.nodeColor;
        const kept = !nodes || nodes.has(i);
        this.nodes.setColorAt(i, kept ? color : faded.copy(this.background).lerp(color, FADED));
      }
      if (this.nodes.instanceColor) this.nodes.instanceColor.needsUpdate = true;
    }
    const tints = this.edgeGeometry.getAttribute("color") as BufferAttribute | undefined;
    if (!tints) return;
    for (let i = 0; i < this.edges.length; i++) {
      // An emphasized edge is as strong as a node.
      const color = !edges ? this.edgeColor : edges.has(i) ? this.nodeColor : fadedEdge;
      tints.setXYZ(i * 2, color.r, color.g, color.b);
      tints.setXYZ(i * 2 + 1, color.r, color.g, color.b);
    }
    tints.needsUpdate = true;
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
    this.nodes.dispose();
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
      const radius = Math.max(this.radii[i]!, smallest);
      this.matrix.makeScale(radius, radius, flat ? 1 : radius);
      this.matrix.setPosition(this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.depthOf(i));
      this.nodes.setMatrixAt(i, this.matrix);
    }
    this.nodes.instanceMatrix.needsUpdate = true;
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
