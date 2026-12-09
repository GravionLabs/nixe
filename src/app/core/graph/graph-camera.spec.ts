import { describe, expect, it } from "vitest";
import { MAX_FIT_ZOOM, MAX_ZOOM, fitCamera, nodeAt, panCamera, zoomCamera } from "./graph-camera";

const size = { width: 264, height: 164 };
const camera = { x: 0, y: 0, zoom: 1 };

describe("graph camera", () => {
  it("fits every node with a margin", () => {
    const positions = Float32Array.from([0, 0, 0, 400, 100, 0]);
    expect(fitCamera(positions, size)).toEqual({ x: 200, y: 50, zoom: 0.5 });
  });

  it("does not blow up a single note and takes an empty graph", () => {
    expect(fitCamera(Float32Array.from([3, 4, 0]), size)).toEqual({
      x: 3,
      y: 4,
      zoom: MAX_FIT_ZOOM,
    });
    expect(fitCamera(new Float32Array(0), size)).toEqual(camera);
  });

  it("pans against the drag, with y up", () => {
    expect(panCamera({ x: 0, y: 0, zoom: 2 }, 10, 20)).toEqual({ x: -5, y: 10, zoom: 2 });
  });

  it("zooms around the pointer and stays in its limits", () => {
    expect(zoomCamera(camera, 2, 232, 82, size)).toEqual({ x: 50, y: 0, zoom: 2 });
    expect(zoomCamera(camera, 1000, 132, 82, size).zoom).toBe(MAX_ZOOM);
  });

  it("finds the nearest node under the pointer", () => {
    const positions = Float32Array.from([0, 0, 0, 8, 0, 0]);
    const radii = Float32Array.from([10, 10]);
    expect(nodeAt(positions, radii, camera, 132, 82, size)).toBe(0);
    expect(nodeAt(positions, radii, camera, 139, 82, size)).toBe(1);
    expect(nodeAt(positions, radii, camera, 200, 82, size)).toBeNull();
  });
});
