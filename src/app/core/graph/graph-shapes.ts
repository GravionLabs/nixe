// The shapes of the nodes; imported by `graph-scene.ts` only, so three.js stays out of the first bundle.
import {
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  IcosahedronGeometry,
  RingGeometry,
} from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/** The radius of the fill inside the ring of a flat node (#1351). */
export const FILL = 0.68;

/** Corners of a round template moved onto the diamond (2D) or octahedron (3D) of the same size. */
export function diamondOf(corners: ArrayLike<number>): Float32Array {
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

/** The band between the two outlines of a group node, as parts of the radius (#1477). */
const GAP_INNER = 0.8;
const GAP_OUTER = 0.88;

/**
 * A circle of radius 1 with a smaller one on top of it: the ring and the fill of a flat node. Between
 * them a band in the ring's color, or the background for a group node: its double outline (#1477).
 */
export function ringed(segments: number): BufferGeometry {
  const ring = new CircleGeometry(1, segments);
  const fill = new CircleGeometry(FILL, segments).translate(0, 0, 0.01);
  const gap = new RingGeometry(GAP_INNER, GAP_OUTER, segments).translate(0, 0, 0.005);
  const ringCount = ring.getAttribute("position").count;
  const fillCount = fill.getAttribute("position").count;
  const corners = new Float32Array([
    ...(ring.getAttribute("position").array as Float32Array),
    ...(fill.getAttribute("position").array as Float32Array),
    ...(gap.getAttribute("position").array as Float32Array),
  ]);
  const faces = [
    ...Array.from(ring.getIndex()!.array),
    ...Array.from(fill.getIndex()!.array, (i) => i + ringCount),
    ...Array.from(gap.getIndex()!.array, (i) => i + ringCount + fillCount),
  ];
  const shape = new BufferGeometry();
  shape.setAttribute("position", new BufferAttribute(corners, 3));
  shape.setIndex(faces);
  shape.userData["parts"] = new Uint8Array(corners.length / 3)
    .fill(1, ringCount)
    .fill(2, ringCount + fillCount);
  ring.dispose();
  fill.dispose();
  gap.dispose();
  return shape;
}

/** An icosahedron with shared corners: 12 vertices and 20 triangles, round enough for a tiny node. */
export function roundish(): BufferGeometry {
  const shape = new IcosahedronGeometry(1, 0);
  // With normals and texture places the corners of two faces differ, and none are shared.
  shape.deleteAttribute("normal");
  shape.deleteAttribute("uv");
  return mergeVertices(shape);
}
