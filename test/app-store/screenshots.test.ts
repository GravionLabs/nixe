import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The App Store screenshots of `pnpm screenshots:store` (#1741), against the sizes of
// https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
// (portrait, iPhone 6.9" and 6.3"). The first App Store build is iPhone only (#1626).
const dir = join(import.meta.dirname, "../../docs/app-store/en-US/screenshots");
const SIZES: Record<string, [number, number]> = {
  "iphone-6.9": [1320, 2868],
  "iphone-6.3": [1206, 2622],
};

/** Width, height and color type from the IHDR chunk, and the names of all chunks. */
function png(file: string) {
  const data = readFileSync(file);
  expect(data.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const chunks: string[] = [];
  for (let at = 8; at < data.length; at += 12 + data.readUInt32BE(at)) {
    chunks.push(data.toString("latin1", at + 4, at + 8));
  }
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    colorType: data[25],
    chunks,
  };
}

const views = (device: string) =>
  readdirSync(join(dir, device))
    .filter((f) => f.endsWith(".png"))
    .sort();

describe("the App Store screenshots", () => {
  it("are there for each iPhone size, and for no other device", () => {
    expect(readdirSync(dir).sort()).toEqual(Object.keys(SIZES).sort());
  });

  it("show five to eight views, the same on each size, numbered in upload order", () => {
    const names = views("iphone-6.9");
    expect(names.length).toBeGreaterThanOrEqual(5);
    expect(names.length).toBeLessThanOrEqual(8);
    for (const device of Object.keys(SIZES)) expect(views(device)).toEqual(names);
    expect(names.every((n, i) => n.startsWith(`${String(i + 1).padStart(2, "0")}-`))).toBe(true);
  });

  const files = Object.keys(SIZES).flatMap((device) =>
    existsSync(join(dir, device)) ? views(device).map((name) => [device, name]) : [],
  );

  it.each(files)("%s/%s has the size of its device and no alpha channel", (device, name) => {
    const { width, height, colorType, chunks } = png(join(dir, device, name));
    expect([width, height]).toEqual(SIZES[device]);
    // 2: RGB; 0: gray. 4 and 6 carry alpha, and tRNS makes a color transparent.
    expect([0, 2]).toContain(colorType);
    expect(chunks).not.toContain("tRNS");
  });
});

// The header image of the product page (#1742): the universal asset of
// https://developer.apple.com/help/app-store-connect/reference/app-information/creative-assets-specifications/
describe("the header image", () => {
  it("is the universal asset, 5244×2950, without an alpha channel", () => {
    const { width, height, colorType, chunks } = png(join(dir, "../header.png"));
    expect([width, height]).toEqual([5244, 2950]);
    expect([0, 2]).toContain(colorType);
    expect(chunks).not.toContain("tRNS");
  });
});
