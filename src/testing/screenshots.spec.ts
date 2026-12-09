import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const views = pathToFileURL(resolve(root, "scripts/screenshots/views.mjs")).href;

interface View {
  name: string;
  run: unknown;
}

describe("scripts/screenshots", () => {
  it("lists the editor, the file tree with backlinks and the search", async () => {
    const mod = (await import(/* @vite-ignore */ views)) as {
      VIEWS: View[];
      VIEWPORT: unknown;
    };
    const names = mod.VIEWS.map((v) => v.name);
    expect(names).toEqual(expect.arrayContaining(["editor", "backlinks", "search"]));
    expect(new Set(names).size).toBe(names.length);
    for (const view of mod.VIEWS) expect(view.run).toBeTypeOf("function");
  });

  it("shoots the graph", async () => {
    const mod = (await import(/* @vite-ignore */ views)) as { VIEWS: View[] };
    expect(mod.VIEWS.map((v) => v.name)).toContain("graph");
  });

  it("exports the step helpers of the e2e tests", async () => {
    const mod = (await import(/* @vite-ignore */ views)) as Record<string, unknown>;
    for (const step of [
      "ready",
      "openNote",
      "openFolder",
      "openView",
      "searchFor",
      "showBacklinks",
    ])
      expect(mod[step], step).toBeTypeOf("function");
  });

  it("fails an unknown view name before it starts a browser", () => {
    const run = spawnSync("node", ["scripts/screenshots.mjs", "nope", "--out", "tmp/none"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("unknown view: nope");
  });

  it("opens the demo server in the light and the dark theme", async () => {
    const href = pathToFileURL(resolve(root, "scripts/browser/playwright.mjs")).href;
    const mod = (await import(/* @vite-ignore */ href)) as {
      THEMES: string[];
      TARGETS: { demo: { name: string; port: number } };
      withBrowser: unknown;
    };
    expect(mod.THEMES).toEqual(["light", "dark"]);
    expect(mod.TARGETS.demo).toEqual({ name: "nixe:serve:demo", port: 1422 });
    expect(mod.withBrowser).toBeTypeOf("function");
  });

  it("leaves a picture in tmp/shots for a failed view, also for a missing demo answer", () => {
    const source = readFileSync(resolve(root, "scripts/screenshots.mjs"), "utf8");
    expect(source).toContain("no demo answer for");
    expect(source).toContain("tmp/shots/failed-");
    expect(source.indexOf("no demo answer for")).toBeLessThan(source.indexOf("catch (err)"));
  });

  it("registers the pnpm script", async () => {
    const pkg = (await import("../../package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["screenshots"]).toBe("node scripts/screenshots.mjs");
  });
});

describe("scripts/graph-bench", () => {
  interface Bench {
    generateGraph(): { nodes: unknown[]; edges: [number, number][] };
    missedLimits(results: { dimensions: number; firstPicture: number; frame: number }[]): string[];
    median(values: number[]): number;
  }
  const load = () =>
    import(
      /* @vite-ignore */ pathToFileURL(resolve(root, "scripts/graph-bench.mjs")).href
    ) as Promise<Bench>;

  it("generates 5000 notes and 15000 different links, the same on every run", async () => {
    const { generateGraph } = await load();
    const graph = generateGraph();
    expect(graph.nodes).toHaveLength(5000);
    const pairs = new Set(graph.edges.map(([a, b]) => (a < b ? `${a} ${b}` : `${b} ${a}`)));
    expect(pairs.size).toBe(15000);
    expect(graph.edges.every(([a, b]) => a !== b && a < 5000 && b < 5000)).toBe(true);
    expect(generateGraph().edges).toEqual(graph.edges);
  });

  it("names a missed limit, and none for numbers at the limits", async () => {
    const { missedLimits, median } = await load();
    expect(missedLimits([{ dimensions: 2, firstPicture: 3000, frame: 100 }])).toEqual([]);
    expect(missedLimits([{ dimensions: 3, firstPicture: 3001, frame: 101 }])).toEqual([
      "3D first picture: 3001 ms > 3000 ms",
      "3D median frame time: 101 ms > 100 ms",
    ]);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
