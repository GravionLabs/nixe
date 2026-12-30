#!/usr/bin/env node
// End-to-end check of the screenshot, the PDF and the DOM of a saved link (#1238, #1239, #1998)
// with a debug build of the app (the screenshot on macOS and Windows only): a local page 3000 CSS
// pixels high with a text that its script writes, rendered by `AppRenderer` in the real web view.
// Run by pdf-export-e2e.mjs, or alone. On Windows also: an address without a server and a download
// give no copy (#2188).
//
//   pnpm tauri build --debug --no-bundle
//   node scripts/link-archive-e2e.mjs src-tauri/target/debug/nixe [directory for the files]
//
// On Linux it needs a display (`xvfb-run -a node ...`).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { argv, env, exit, platform } from "node:process";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

import { pageCount } from "./pdf-info.mjs";

const TIMEOUT_MS = 180_000;
const PARAGRAPHS = Array.from(
  { length: 60 },
  (_, i) => `<p>Paragraph ${i + 1} of a page that is much longer than one screen.</p>`,
).join("\n");
/** Joined only by the script of the page, so the source of the page does not hold the text. */
const SCRIPT_WORDS = ["Written", "by", "the", "script"];
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Long page</title></head>
<body style="margin:0;background:#fff">
<div style="height:2800px;overflow:hidden"><h1 style="margin:0">Long page</h1>
<p id="late"></p>
<script>document.getElementById("late").textContent = ${JSON.stringify(SCRIPT_WORDS)}.join(" ");</script>
${PARAGRAPHS}
</div>
<div style="height:200px;background:#f0f"></div>
</body></html>
`;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

/** The Paeth predictor of the PNG filter 4. */
function paeth(left, up, corner) {
  const base = left + up - corner;
  const [a, b, c] = [left, up, corner].map((value) => Math.abs(base - value));
  if (a <= b && a <= c) return left;
  return b <= c ? up : corner;
}

/** Size and pixels of a PNG as the web views write it: RGB or RGBA, 8 or 16 bit, not interlaced. */
export function readPng(png) {
  check(png.subarray(0, 8).toString("latin1") === "\x89PNG\r\n\x1a\n", "not a PNG");
  const data = [];
  let header;
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    if (type === "IHDR") header = body;
    if (type === "IDAT") data.push(body);
  }
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, color, , , interlace] = header.subarray(8);
  check(
    (depth === 8 || depth === 16) && (color === 2 || color === 6) && interlace === 0,
    `PNG of depth ${depth}, color type ${color}, interlace ${interlace}: not read`,
  );
  const step = ((color === 6 ? 4 : 3) * depth) / 8;
  const line = width * step;
  const raw = inflateSync(Buffer.concat(data));
  const pixels = Buffer.alloc(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const at = y * line + x;
      const left = x >= step ? pixels[at - step] : 0;
      const up = y > 0 ? pixels[at - line] : 0;
      const corner = x >= step && y > 0 ? pixels[at - line - step] : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      pixels[at] = (raw[y * (line + 1) + 1 + x] + predicted) & 0xff;
    }
  }
  /** Red, green and blue of a pixel, 0 to 255. */
  const rgb = (x, y) =>
    [0, 1, 2].map((channel) => pixels[y * line + x * step + (channel * depth) / 8]);
  return { width, height, rgb };
}

/** True when the bottom tenth holds the magenta block; a color profile may shift it a little. */
function hasBottomBlock({ width, height, rgb }) {
  for (let y = Math.floor(height * 0.9); y < height; y++) {
    const [red, green, blue] = rgb(width >> 1, y);
    if (red > 180 && green < 100 && blue > 180) return true;
  }
  return false;
}

/** Runs the app without blocking this process, which serves the page. */
function render(binary, extra) {
  return new Promise((done, failed) => {
    const child = spawn(binary, [], {
      env: { ...env, ...extra },
      stdio: "inherit",
      timeout: TIMEOUT_MS,
    });
    child.on("error", failed);
    child.on("exit", (status, signal) => done(signal ?? status));
  });
}

/** A port of `127.0.0.1` without a server: opened and closed again. */
async function closedPort() {
  const server = createServer();
  await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address();
  await new Promise((closed) => server.close(closed));
  return port;
}

/** A render of `url` that has to fail and to write neither the PDF nor the DOM. */
async function checkNoCopy(binary, extra, url, out) {
  rmSync(out, { recursive: true, force: true });
  const status = await render(binary, {
    ...extra,
    NIXE_RENDER_E2E: url,
    NIXE_RENDER_E2E_OUT: out,
  });
  check(status === 1, `link archive ${url}: the render ended with ${status}, expected 1`);
  for (const name of ["page.pdf", "page.html"]) {
    check(!existsSync(join(out, name)), `link archive ${url}: ${name} was written`);
  }
}

export async function main(binary, keep) {
  const work = mkdtempSync(join(tmpdir(), "nixe-link-e2e-"));
  const download = `nixe-link-e2e-${process.pid}-${Date.now()}.bin`;
  const server = createServer((request, response) => {
    if (request.url === "/download") {
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${download}"`,
      });
      response.end("not a page");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  try {
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    const out = keep ? resolve(keep, "link-archive") : join(work, "out");
    rmSync(out, { recursive: true, force: true });
    const origin = `http://127.0.0.1:${server.address().port}`;
    // The check must not touch the app data of whoever runs it, nor reach a printer (Linux).
    const isolated = {
      XDG_DATA_HOME: join(work, "data"),
      XDG_CONFIG_HOME: join(work, "config"),
      CUPS_SERVER: "127.0.0.1:1",
    };
    const status = await render(binary, {
      ...isolated,
      NIXE_RENDER_E2E: `${origin}/`,
      NIXE_RENDER_E2E_OUT: out,
    });
    check(status === 0, `link archive: the render ended with ${status}`);
    // WebKitGTK makes no snapshot of the hidden window under Xvfb: no screenshot on Linux.
    for (const name of platform === "linux" ? [] : ["page.png", "page-2.png"]) {
      const image = readPng(readFileSync(join(out, name)));
      const size = `${image.width} x ${image.height}`;
      console.log(`  link archive ${name}: ${size}`);
      // macOS may write more pixels than points; Windows fixes the scale factor at 1.
      check(
        platform !== "win32" || image.width === 1280,
        `link archive ${name}: ${size}, not 1280 wide`,
      );
      check(image.height >= 2 * image.width, `link archive ${name}: ${size}, not the full page`);
      check(hasBottomBlock(image), `link archive ${name}: the block at the bottom is missing`);
    }
    for (const name of ["page.pdf", "page-2.pdf"]) {
      const pdf = readFileSync(join(out, name));
      check(pdf.subarray(0, 5).toString() === "%PDF-", `link archive ${name}: not a PDF`);
      const pages = pageCount(pdf);
      console.log(`  link archive ${name}: ${pdf.length} bytes, ${pages} pages`);
      check(pages >= 2, `link archive ${name}: ${pages} pages, expected at least two`);
    }
    const written = `>${SCRIPT_WORDS.join(" ")}</p>`;
    for (const name of ["page.html", "page-2.html"]) {
      const dom = readFileSync(join(out, name), "utf8");
      console.log(`  link archive ${name}: ${dom.length} characters`);
      check(dom.includes(written), `link archive ${name}: the text of the script is missing`);
    }
    // Windows only: macOS waits 30 s for a failed load, and Linux behaves differently.
    if (platform === "win32") {
      const none = join(work, "none");
      await checkNoCopy(binary, isolated, `http://127.0.0.1:${await closedPort()}/`, none);
      await checkNoCopy(binary, isolated, `${origin}/download`, none);
      const saved = join(homedir(), "Downloads", download);
      check(!existsSync(saved), `link archive: the download was written to ${saved}`);
      console.log("  link archive: no copy of a failed load or a download");
    }
    console.log("link archive: ok");
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(argv[1] ?? "").href) {
  const [binary, keep] = argv.slice(2);
  if (!binary) {
    console.error(
      "usage: node scripts/link-archive-e2e.mjs <nixe binary> [directory for the files]",
    );
    exit(2);
  }
  await main(resolve(binary), keep);
}
