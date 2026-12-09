/** The part of the layout that is shown: its center and the pixels per layout unit. */
export interface GraphCamera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;
/** The largest zoom of *Fit*, so that a few notes are not blown up. */
export const MAX_FIT_ZOOM = 2;
const FIT_MARGIN = 32;
/** A small node is still hit this far from its center, in pixels. */
export const MIN_HIT_RADIUS = 6;

const clamp = (zoom: number) => Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);

/** The camera that shows every node. `positions` hold x, y, z per node. */
export function fitCamera(positions: Float32Array, size: Size): GraphCamera {
  if (positions.length === 0) return { x: 0, y: 0, zoom: 1 };
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]!);
    maxX = Math.max(maxX, positions[i]!);
    minY = Math.min(minY, positions[i + 1]!);
    maxY = Math.max(maxY, positions[i + 1]!);
  }
  const room = (side: number) => Math.max(side - 2 * FIT_MARGIN, 1);
  const zoom = Math.min(
    room(size.width) / Math.max(maxX - minX, 1),
    room(size.height) / Math.max(maxY - minY, 1),
    MAX_FIT_ZOOM,
  );
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom: clamp(zoom) };
}

/** Moves the picture by a drag of `dx`, `dy` pixels; the y axis of the layout points up. */
export function panCamera(camera: GraphCamera, dx: number, dy: number): GraphCamera {
  return { ...camera, x: camera.x - dx / camera.zoom, y: camera.y + dy / camera.zoom };
}

/** Zooms by `factor`; the point at `px`, `py` (pixels from the top left) stays where it is. */
export function zoomCamera(
  camera: GraphCamera,
  factor: number,
  px: number,
  py: number,
  size: Size,
): GraphCamera {
  const zoom = clamp(camera.zoom * factor);
  const dx = px - size.width / 2;
  const dy = size.height / 2 - py;
  return {
    x: camera.x + dx / camera.zoom - dx / zoom,
    y: camera.y + dy / camera.zoom - dy / zoom,
    zoom,
  };
}

/** The pixel from the top left at which node `index` is drawn. */
export function screenOf(
  positions: Float32Array,
  index: number,
  camera: GraphCamera,
  size: Size,
): { x: number; y: number } {
  return {
    x: size.width / 2 + (positions[index * 3]! - camera.x) * camera.zoom,
    y: size.height / 2 - (positions[index * 3 + 1]! - camera.y) * camera.zoom,
  };
}

/** The node under the pixel `px`, `py`: the one with the nearest center, or null. */
export function nodeAt(
  positions: Float32Array,
  radii: Float32Array,
  camera: GraphCamera,
  px: number,
  py: number,
  size: Size,
): number | null {
  const x = camera.x + (px - size.width / 2) / camera.zoom;
  const y = camera.y + (size.height / 2 - py) / camera.zoom;
  let found: number | null = null;
  let nearest = Infinity;
  for (let i = 0; i < radii.length; i++) {
    const distance = Math.hypot(positions[i * 3]! - x, positions[i * 3 + 1]! - y);
    if (distance > Math.max(radii[i]!, MIN_HIT_RADIUS / camera.zoom) || distance >= nearest)
      continue;
    found = i;
    nearest = distance;
  }
  return found;
}
