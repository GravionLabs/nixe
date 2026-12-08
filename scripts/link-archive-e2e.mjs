#!/usr/bin/env node
// End-to-end check of the PDF of a saved link (#1238) with a debug build of the app: a local page
// longer than one screen, rendered by `AppRenderer` in the real web view. Run by
// pdf-export-e2e.mjs, or alone:
//
//   pnpm tauri build --debug --no-bundle
//   node scripts/link-archive-e2e.mjs src-tauri/target/debug/nixe [directory for the PDFs]
//
// On Linux it needs a display (`xvfb-run -a node ...`). Windows has no PDF of a link yet.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { argv, env, exit, platform } from "node:process";
import { pathToFileURL } from "node:url";

import { pageCount } from "./pdf-info.mjs";

const TIMEOUT_MS = 180_000;
const PARAGRAPHS = Array.from(
  { length: 120 },
  (_, i) => `<p>Paragraph ${i + 1} of a page that is much longer than one screen.</p>`,
).join("\n");
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Long page</title></head>
<body><h1>Long page</h1>
${PARAGRAPHS}
</body></html>
`;

function check(condition, message) {
  if (!condition) throw new Error(message);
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

export async function main(binary, keep) {
  if (platform === "win32") {
    console.log("link archive: skipped, no PDF of a link on Windows yet");
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "nixe-link-e2e-"));
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  try {
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    const out = keep ? resolve(keep, "link-archive") : join(work, "out");
    rmSync(out, { recursive: true, force: true });
    const status = await render(binary, {
      NIXE_RENDER_E2E: `http://127.0.0.1:${server.address().port}/`,
      NIXE_RENDER_E2E_OUT: out,
      // The check must not touch the app data of whoever runs it, nor reach a printer (Linux).
      XDG_DATA_HOME: join(work, "data"),
      XDG_CONFIG_HOME: join(work, "config"),
      CUPS_SERVER: "127.0.0.1:1",
    });
    check(status === 0, `link archive: the render ended with ${status}`);
    for (const name of ["page.pdf", "page-2.pdf"]) {
      const pdf = readFileSync(join(out, name));
      check(pdf.subarray(0, 5).toString() === "%PDF-", `link archive ${name}: not a PDF`);
      const pages = pageCount(pdf);
      console.log(`  link archive ${name}: ${pdf.length} bytes, ${pages} pages`);
      check(pages >= 2, `link archive ${name}: ${pages} pages, expected at least two`);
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
      "usage: node scripts/link-archive-e2e.mjs <nixe binary> [directory for the PDFs]",
    );
    exit(2);
  }
  await main(resolve(binary), keep);
}
