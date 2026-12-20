import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * #1704: on the user bus of the runner every app start of the Linux PDF export waited 25 s for
 * xdg-desktop-portal. A session bus of its own answers at once.
 */
describe("ci pdf-export on Linux", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const step = /^ {6}- name: Export a note as PDF \(Linux\)\n(?: {8}.*\n|\n)*/m.exec(ci)![0];

  it("runs the export with a session bus and a display of its own", () => {
    expect(step).toMatch(
      /^ {8}run: dbus-run-session -- xvfb-run -a node scripts\/pdf-export-e2e\.mjs /m,
    );
  });

  it("keeps WebKit off the DMA-BUF renderer", () => {
    expect(step).toContain('WEBKIT_DISABLE_DMABUF_RENDERER: "1"');
  });
});
