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
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from "three";

import type { GraphCamera, Size } from "./graph-camera";
import type { GraphEdge } from "./graph-layout-core";
import { WebGlUnavailableError, type GraphColors, type GraphRenderer } from "./graph-renderer";

const SEGMENTS = 20;
/** No node is drawn smaller than this radius in pixels. */
const MIN_RADIUS = 1.5;

export function createThreeRenderer(canvas: HTMLCanvasElement): GraphRenderer {
  // Asked first: three.js writes an error to the console when it gets no context.
  const context = canvas.getContext("webgl2", { antialias: true });
  if (!context) throw new WebGlUnavailableError();
  return new ThreeGraphRenderer(new WebGLRenderer({ canvas, context, antialias: true }));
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
  private readonly circle = new CircleGeometry(1, SEGMENTS);
  private readonly nodeMaterial = new MeshBasicMaterial();
  private readonly edgeGeometry = new BufferGeometry();
  private readonly edgeMaterial = new LineBasicMaterial();
  private readonly lines = new LineSegments(this.edgeGeometry, this.edgeMaterial);
  private readonly background = new Color();
  private readonly convert = colorConverter();
  private readonly matrix = new Matrix4();
  private nodes: InstancedMesh | null = null;
  private radii: Float32Array = new Float32Array(0);
  private positions = new Float32Array(0);
  private edges: readonly GraphEdge[] = [];
  private view: GraphCamera = { x: 0, y: 0, zoom: 1 };
  private size: Size = { width: 0, height: 0 };
  private frame = 0;

  constructor(private readonly renderer: WebGLRenderer) {
    this.camera.position.z = 10;
    this.scene.background = this.background;
    this.lines.frustumCulled = false;
    this.scene.add(this.lines);
  }

  setGraph(radii: Float32Array, edges: readonly GraphEdge[]): void {
    this.radii = radii;
    this.edges = edges;
    this.positions = new Float32Array(radii.length * 3);
    this.removeNodes();
    this.nodes = new InstancedMesh(this.circle, this.nodeMaterial, radii.length);
    this.nodes.instanceMatrix.setUsage(DynamicDrawUsage);
    this.nodes.frustumCulled = false;
    // The circles are drawn over the ends of their lines.
    this.nodes.renderOrder = 1;
    this.scene.add(this.nodes);
    const ends = new BufferAttribute(new Float32Array(edges.length * 6), 3);
    this.edgeGeometry.dispose();
    this.edgeGeometry.setAttribute("position", ends.setUsage(DynamicDrawUsage));
    this.placeNodes();
    this.placeEdges();
  }

  setPositions(positions: Float32Array): void {
    this.positions.set(positions.subarray(0, this.positions.length));
    this.placeNodes();
    this.placeEdges();
  }

  setCamera(camera: GraphCamera): void {
    const zoomed = camera.zoom !== this.view.zoom;
    this.view = camera;
    this.project();
    if (zoomed) this.placeNodes();
    else this.draw();
  }

  setColors(colors: GraphColors): void {
    this.convert(colors.background, this.background);
    for (const [css, material] of [
      [colors.node, this.nodeMaterial],
      [colors.edge, this.edgeMaterial],
    ] as const) {
      material.opacity = this.convert(css, material.color);
      material.transparent = material.opacity < 1;
      material.needsUpdate = true;
    }
    this.draw();
  }

  resize(size: Size, pixelRatio: number): void {
    this.size = size;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(size.width, size.height, false);
    this.project();
    this.draw();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.removeNodes();
    this.circle.dispose();
    this.nodeMaterial.dispose();
    this.edgeGeometry.dispose();
    this.edgeMaterial.dispose();
    this.renderer.dispose();
    // Browsers keep few contexts alive; do not wait for the garbage collector.
    this.renderer.forceContextLoss();
  }

  private removeNodes(): void {
    if (!this.nodes) return;
    this.scene.remove(this.nodes);
    this.nodes.dispose();
    this.nodes = null;
  }

  private project(): void {
    const { x, y, zoom } = this.view;
    const width = this.size.width / 2 / zoom;
    const height = this.size.height / 2 / zoom;
    Object.assign(this.camera, { left: -width, right: width, top: height, bottom: -height });
    this.camera.position.set(x, y, 10);
    this.camera.updateProjectionMatrix();
  }

  private placeNodes(): void {
    if (!this.nodes) return;
    const smallest = MIN_RADIUS / this.view.zoom;
    for (let i = 0; i < this.radii.length; i++) {
      const radius = Math.max(this.radii[i]!, smallest);
      this.matrix.makeScale(radius, radius, 1);
      this.matrix.setPosition(this.positions[i * 3]!, this.positions[i * 3 + 1]!, 0);
      this.nodes.setMatrixAt(i, this.matrix);
    }
    this.nodes.instanceMatrix.needsUpdate = true;
    this.draw();
  }

  private placeEdges(): void {
    const ends = this.edgeGeometry.getAttribute("position") as BufferAttribute | undefined;
    if (!ends) return;
    this.edges.forEach(({ source, target }, i) => {
      ends.setXYZ(i * 2, this.positions[source * 3]!, this.positions[source * 3 + 1]!, 0);
      ends.setXYZ(i * 2 + 1, this.positions[target * 3]!, this.positions[target * 3 + 1]!, 0);
    });
    ends.needsUpdate = true;
    this.draw();
  }

  /** One picture per frame, and none while nothing changes. */
  private draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
    });
  }
}
