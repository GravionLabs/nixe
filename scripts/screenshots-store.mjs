// The App Store screenshots (#1741): `pnpm screenshots:store [name...] [--out <dir>]` writes
// `<device>/<name>.png` for every device of `DEVICES` (default folder `docs/app-store/en-US/screenshots`).
// The app runs as an iPhone (its user agent, touch, the scale of the screen) with the demo backend,
// a fixed clock and no animation, so two runs give the same images. It is rendered between the
// status bar and the home indicator, as on the device: under the status bar the top row of the app
// goes on (the bar of the note, or the drawer), under the home indicator the frame color. The pictures are PNG without an alpha channel, as App Store Connect wants them.
// The view `header` is the header image of the product page (#1742), written next to the folder of
// the screenshots (`docs/app-store/en-US/header.png`); without names all views and the header run.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { TARGETS, withBrowser } from "./browser/playwright.mjs";
import { renderHeader } from "./screenshots/store-header.mjs";
import { DEVICES, IPHONE_USER_AGENT, STORE_VIEWS } from "./screenshots/store-views.mjs";
import { TIME } from "./screenshots/views.mjs";

const args = process.argv.slice(2);
const outFlag = args.indexOf("--out");
const out = resolve(outFlag >= 0 ? args[outFlag + 1] : "docs/app-store/en-US/screenshots");
const wanted = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");

/**
 * The picture of the whole screen: the app's picture between the bands, the top band its stretched
 * first row, the bottom band `background`. Drawn on a canvas in device pixels, so nothing is scaled.
 */
async function frame(browser, device, shot, background) {
  const width = device.width * device.scale;
  const height = device.height * device.scale;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.setContent('<body style="margin:0"><canvas style="display:block"></canvas></body>');
    await page.evaluate(
      async ({ src, width, height, top, background }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.querySelector("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, top);
        ctx.drawImage(img, 0, 0, width, 1, 0, 0, width, top);
        ctx.fillStyle = background;
        ctx.fillRect(0, top + img.height, width, height - top - img.height);
      },
      {
        src: `data:image/png;base64,${shot.toString("base64")}`,
        width,
        height,
        top: device.top * device.scale,
        background,
      },
    );
    return await page.screenshot({ animations: "disabled", caret: "hide" });
  } finally {
    await context.close();
  }
}

async function main() {
  const unknown = wanted.filter((n) => n !== "header" && !STORE_VIEWS.some((v) => v.name === n));
  if (unknown.length) {
    console.error(
      `unknown view: ${unknown.join(", ")} (${STORE_VIEWS.map((v) => v.name).join(", ")}, header)`,
    );
    return 2;
  }
  const views = wanted.length ? STORE_VIEWS.filter((v) => wanted.includes(v.name)) : STORE_VIEWS;
  const failures = [];
  const header = !wanted.length || wanted.includes("header");
  const code = await withBrowser(TARGETS.demo, async ({ open, browser }) => {
    if (header) {
      const file = join(dirname(out), "header.png");
      await renderHeader(browser, file).then(
        () => console.log(file),
        (err) => failures.push(`header: ${err.message}`),
      );
    }
    for (const device of DEVICES) {
      mkdirSync(join(out, device.name), { recursive: true });
      for (const view of views) {
        const viewport = {
          width: device.width,
          height: device.height - device.top - device.bottom,
        };
        const page = await open("/", view.theme, viewport, {
          time: Date.parse(TIME),
          reducedMotion: true,
          device: {
            userAgent: IPHONE_USER_AGENT,
            deviceScaleFactor: device.scale,
            isMobile: true,
            hasTouch: true,
          },
        });
        page.setDefaultTimeout(10_000);
        try {
          await view.run(page);
          // Let the signals settle: the fonts, the slide-in of a drawer or a sheet.
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(600);
          const missing = await page.evaluate(() => window.__demoFailures ?? []);
          if (missing.length) {
            throw new Error(`no demo answer for ${[...new Set(missing)].join(", ")}`);
          }
          const shot = await page.screenshot({ animations: "disabled", caret: "hide" });
          // What the device shows below the app: the frame color, as on the bar at the top.
          const background = await page.evaluate(() => {
            const style = getComputedStyle(document.documentElement);
            return style.getPropertyValue("--h-surface-frame").trim() || style.backgroundColor;
          });
          const file = join(out, device.name, `${view.name}.png`);
          writeFileSync(file, await frame(browser, device, shot, background));
          console.log(file);
        } catch (err) {
          failures.push(
            `${view.name} (${device.name}): ${err.message.split("\n").slice(0, 3).join(" ")}`,
          );
          // What the page showed when the view failed, for a look (git-ignored `tmp/`).
          mkdirSync("tmp/shots", { recursive: true });
          await page
            .screenshot({ path: `tmp/shots/failed-store-${device.name}-${view.name}.png` })
            .catch(() => {});
        } finally {
          await page
            .context()
            .close()
            .catch(() => {});
        }
      }
    }
    return 0;
  });
  if (failures.length) {
    console.error(`\n${failures.length} failed:\n- ${failures.join("\n- ")}`);
    return 1;
  }
  return code;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message);
    process.exit(1);
  },
);
