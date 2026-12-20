// The header image of the App Store product page (#1742): the universal asset, which App Store
// Connect uses for the header (cropped to 21:9) and the search results. Sizes and safe areas from
// https://developer.apple.com/help/app-store-connect/reference/app-information/creative-assets-specifications/
import { readFileSync, writeFileSync } from "node:fs";

/** The universal asset (16:9), PNG without alpha. */
export const HEADER = { width: 5244, height: 2950 };

/**
 * Where the icon, the name and the claim must lie, in pixels of the universal asset: the safe area
 * of the universal asset (1402×962 at 1921/660) cut with the safe area of the header (1646×661 at
 * 1097/493 of the centered 3840×1646 crop, that is at 1799/1145 here).
 */
export const SAFE = { left: 1921, top: 1145, right: 1921 + 1402, bottom: 660 + 962 };

const ICON = "src-tauri/icons/icon-source.svg";
const CLAIM = "docs/app-store/en-US/claim.txt";
const NAME = "Nixe Notes";

function html(icon, claim) {
  const { width, height } = HEADER;
  const middle = (SAFE.top + SAFE.bottom) / 2;
  return `<!doctype html><html><head><style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body {
    position: relative;
    background: radial-gradient(circle at 50% 40%, #135f8f 0%, #0a3556 45%, #061c33 100%);
    font-family: -apple-system, "SF Pro Display", "Helvetica Neue", Arial, sans-serif;
    color: #ffffff;
  }
  #brand {
    position: absolute; left: ${SAFE.left}px; width: ${SAFE.right - SAFE.left}px;
    top: ${middle}px; transform: translateY(-50%);
    display: flex; align-items: center; justify-content: center; gap: 72px;
  }
  #icon { width: 360px; height: 360px; filter: drop-shadow(0 24px 48px rgba(0, 0, 0, 0.45)); }
  #name { font-size: 150px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.05; }
  #claim { font-size: 50px; font-weight: 500; color: #7ff3e4; margin-top: 24px; white-space: nowrap; }
</style></head><body>
  <div id="brand">
    <img id="icon" src="data:image/svg+xml;base64,${Buffer.from(icon).toString("base64")}" alt="">
    <div><div id="name">${NAME}</div><div id="claim">${claim}</div></div>
  </div>
</body></html>`;
}

/** Renders the header image to `file`; throws when the icon, the name or the claim leave `SAFE`. */
export async function renderHeader(browser, file) {
  const claim = readFileSync(CLAIM, "utf8").trim();
  const context = await browser.newContext({ viewport: HEADER, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.setContent(html(readFileSync(ICON, "utf8"), claim));
    await page.evaluate(() => document.fonts.ready);
    for (const id of ["icon", "name", "claim"]) {
      const box = await page.locator(`#${id}`).boundingBox();
      const inside =
        box.x >= SAFE.left &&
        box.y >= SAFE.top &&
        box.x + box.width <= SAFE.right &&
        box.y + box.height <= SAFE.bottom;
      if (!inside) throw new Error(`header: #${id} leaves the safe area (${JSON.stringify(box)})`);
    }
    writeFileSync(file, await page.screenshot({ animations: "disabled" }));
  } finally {
    await context.close();
  }
}
