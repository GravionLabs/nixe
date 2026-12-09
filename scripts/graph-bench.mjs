// Measures the Graph tab with 5000 notes and 15000 links (#1232): `node scripts/graph-bench.mjs` opens it
// in the demo build with a generated graph, in headless Chromium (WebGL in software), and prints for
// 2D and 3D the time to the first picture, the time until the layout rests and the median frame time
// while panning. It exits 1 when a limit is missed. Not part of CI: a time limit on a shared runner is
// flaky. The numbers are in `docs/frontend/graph.md`.
import { registerHooks } from "node:module";
import { cpus, totalmem } from "node:os";
import { pathToFileURL } from "node:url";
import { TARGETS, withBrowser } from "./browser/playwright.mjs";

export const NOTES = 5000;
export const LINKS = 15000;
/** What "usable" means, in milliseconds. */
export const LIMITS = { firstPicture: 3000, frame: 100 };

const VAULT = "/fake/Notes";
/** How many pointer moves a pan has. */
const MOVES = 60;

/**
 * A `vault_graph` answer, the same on every run: each note links to earlier ones, mostly to those that
 * have many links already, so a few hubs and many leaves come out as in a real vault.
 */
export function generateGraph(notes = NOTES, links = LINKS) {
  let seed = 1232;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const below = (n) => Math.floor(random() * n);
  const nodes = Array.from({ length: notes }, (_, i) => ({
    root: 0,
    path: `Folder ${i % 12}/Note ${i}.md`,
    title: `Note ${i}`,
    kind: "note",
    tags: [`topic-${i % 20}`],
  }));
  const edges = [];
  const seen = new Set();
  /** Every end of every edge: a draw from it prefers the notes with many links. */
  const ends = [0];
  const link = (source, target) => {
    const key = source < target ? `${source} ${target}` : `${target} ${source}`;
    if (source === target || seen.has(key)) return;
    seen.add(key);
    edges.push([source, target]);
    ends.push(source, target);
  };
  const each = Math.floor(links / notes);
  for (let i = 1; i < notes; i++) {
    for (let k = 0; k < each; k++) link(i, random() < 0.5 ? ends[below(ends.length)] : below(i));
  }
  while (edges.length < links) link(below(notes), below(notes));
  return { roots: [{ name: "Notes", path: VAULT }], nodes, edges };
}

/** The limits the results miss, as texts. */
export function missedLimits(results) {
  return results.flatMap(({ dimensions, firstPicture, frame }) =>
    [
      [firstPicture, LIMITS.firstPicture, "first picture"],
      [frame, LIMITS.frame, "median frame time"],
    ]
      .filter(([value, limit]) => !(value <= limit))
      .map(([value, limit, name]) => `${dimensions}D ${name}: ${value} ms > ${limit} ms`),
  );
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * Runs in the page before the app: notes when the layout worker first reports positions and when it
 * rests, and when each picture of the nodes is done.
 */
function probe() {
  const bench = (window.__bench = { tick: null, rest: null, frames: [], renderer: null });
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", ({ data }) => {
        if (data?.type === "tick") bench.tick ??= performance.now();
        if (data?.type === "rest") bench.rest ??= performance.now();
      });
    }
  };
  const gl = WebGL2RenderingContext.prototype;
  const pixel = new Uint8Array(4);
  // The nodes are the one indexed draw call and the last thing of a frame; the edges are lines.
  const { value: draw } = Object.getOwnPropertyDescriptor(gl, "drawElements");
  gl.drawElements = function (...args) {
    draw.apply(this, args);
    // Reading a pixel waits until the picture is drawn.
    this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
    const info = this.getExtension("WEBGL_debug_renderer_info");
    bench.renderer ??= this.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : this.RENDERER);
    // Before the first positions all notes are in one spot: that is no picture of the graph.
    if (bench.tick !== null) bench.frames.push(performance.now());
  };
}

/**
 * Runs in the page while the button is down: one pointer move per animation frame, so the next picture
 * is never waited for by the driver; returns when each picture of the pan was done.
 */
function pan(canvas, { x, y, buttons, moves }) {
  const bench = window.__bench;
  bench.frames = [];
  return new Promise((done) => {
    let i = 0;
    const step = () => {
      if (++i > moves) return done(bench.frames);
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          pointerId: bench.pointer,
          pointerType: "mouse",
          buttons,
          clientX: x + 150 * Math.sin(i / 8),
          clientY: y + 80 * Math.sin(i / 5),
        }),
      );
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** The answers of the fake backend; the files of the e2e tests are TypeScript without extensions. */
async function fakeVault() {
  registerHooks({
    resolve(specifier, context, next) {
      const bare = specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier);
      const target = bare ? `${specifier}.ts` : specifier;
      const found = next(target, context);
      return target.endsWith(".ts") ? { ...found, format: "module-typescript" } : found;
    },
  });
  return (await import("../e2e/fake-vault.ts")).FAKE_VAULT;
}

async function measure(open, url, script, graph, dimensions) {
  const answers = {
    ...script,
    read_app_settings: JSON.stringify({
      lastFolder: VAULT,
      recentVaults: [VAULT],
      graphDimensions: dimensions,
    }),
    index_status: { state: "ready", done: NOTES, total: NOTES, notes: NOTES, error: null },
  };
  // Empty at first: the app must not start before the init scripts are there.
  const page = await open("about:blank", "light");
  try {
    await page.addInitScript((value) => (window.__demoScript = value), answers);
    await page.addInitScript(probe);
    await page.goto(new URL("?backend=fake", url).href);
    await page.getByRole("treeitem").first().waitFor();
    await page.evaluate((value) => window.__demo.answer("vault_graph", value), graph);

    const start = await page
      .getByRole("button", { name: "Graph", exact: true })
      .evaluate((button) => {
        const now = performance.now();
        button.click();
        return now;
      });
    await page.waitForFunction(() => window.__bench.frames.length > 0, null, { timeout: 60_000 });
    await page.waitForFunction(() => window.__bench.rest !== null, null, { timeout: 300_000 });
    const { first, rest } = await page.evaluate(() => ({
      first: window.__bench.frames[0],
      rest: window.__bench.rest,
    }));
    // The pictures of the last positions are done.
    await page.waitForTimeout(1000);

    const canvas = page.locator("app-graph canvas");
    const box = await canvas.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // A drag pans in 2D; in 3D the left button orbits and the right one pans.
    const button = dimensions === 3 ? "right" : "left";
    await canvas.evaluate((element) =>
      element.addEventListener(
        "pointerdown",
        (event) => (window.__bench.pointer = event.pointerId),
      ),
    );
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    const frames = await canvas.evaluate(pan, {
      x,
      y,
      buttons: dimensions === 3 ? 2 : 1,
      moves: MOVES,
    });
    await page.mouse.up({ button });

    const missing = await page.evaluate(() => window.__demoFailures ?? []);
    if (missing.length) throw new Error(`no fake answer for ${[...new Set(missing)].join(", ")}`);
    if (frames.length < MOVES / 2) throw new Error(`${dimensions}D: panning drew no pictures`);
    return {
      dimensions,
      firstPicture: Math.round(first - start),
      rest: Math.round(rest - start),
      frame: Math.round(median(frames.slice(1).map((at, i) => at - frames[i]))),
      renderer: await page.evaluate(() => window.__bench.renderer),
    };
  } finally {
    await page.context().close();
  }
}

async function main() {
  const script = await fakeVault();
  const graph = generateGraph();
  const results = await withBrowser(TARGETS.demo, async ({ open, url }) => {
    // A dev server compiles the lazy chunks on their first request; that is not the app's time.
    await measure(open, url, script, generateGraph(50, 150), 2);
    return [await measure(open, url, script, graph, 2), await measure(open, url, script, graph, 3)];
  });
  const cpu = cpus();
  console.log(`${graph.nodes.length} notes, ${graph.edges.length} links`);
  console.log(
    `${cpu[0]?.model.trim()}, ${cpu.length} threads, ${Math.round(totalmem() / 2 ** 30)} GiB`,
  );
  console.log(`WebGL: ${results[0].renderer}`);
  for (const { dimensions, firstPicture, rest, frame } of results) {
    console.log(
      `${dimensions}D  first picture ${firstPicture} ms  layout at rest ${rest} ms  median frame while panning ${frame} ms`,
    );
  }
  const missed = missedLimits(results);
  for (const text of missed) console.error(`limit missed: ${text}`);
  return missed.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  );
}
