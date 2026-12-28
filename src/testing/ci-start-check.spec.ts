import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DEBUG_CFG = "#[cfg(all(desktop, debug_assertions))]";

/**
 * True when the nearest `DEBUG_CFG` line above the end of `prefix` has no `;` between it and the
 * end. Walks the lines back one by one, so no regex repeats over the same text.
 */
function gatedByDebugCfg(prefix: string): boolean {
  const lines = prefix.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]!.trim() === DEBUG_CFG) return true;
    if (lines[i]!.includes(";")) return false;
  }
  return false;
}

/**
 * #1950: the `start-check` job of ci.yml builds the app as `pdf-export` does and starts it on Linux
 * with a copy of the fixture vault. Only a debug build reports its start.
 */
describe("ci start-check", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const job = (id: string): string =>
    new RegExp(`^ {2}${id}:\\n(?: {3,}.*\\n|\\n| {2}#.*\\n)*`, "m").exec(ci)![0];
  const startCheck = job("start-check");

  it("builds the app as pdf-export does", () => {
    const pdf = job("pdf-export");
    const used = (text: string) => [...text.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    // pdf-export also uploads its PDFs.
    expect(used(startCheck)).toEqual(used(pdf).filter((u) => !u!.includes("upload-artifact")));
    for (const line of [
      "      CARGO_INCREMENTAL: 0\n",
      "      CARGO_PROFILE_DEV_DEBUG: 0\n",
      "          cache-save: ${{ github.ref == 'refs/heads/release/next' }}\n",
      "      - run: pnpm install --frozen-lockfile\n",
      "      - run: pnpm tauri build --debug --no-bundle\n",
    ]) {
      expect(pdf).toContain(line);
      expect(startCheck).toContain(line);
    }
  });

  it("runs the script on Linux with a session bus and a display of its own", () => {
    expect(startCheck).toContain("    runs-on: ubuntu-24.04\n");
    expect(startCheck).toContain('          WEBKIT_DISABLE_DMABUF_RENDERER: "1"\n');
    expect(startCheck).toContain(
      "        run: dbus-run-session -- xvfb-run -a node scripts/start-check-e2e.mjs src-tauri/target/debug/nixe\n",
    );
  });

  it("is needed by the ci job", () => {
    expect(job("ci")).toMatch(/^ {4}needs: \[.*\bstart-check\]$/m);
  });

  it("has a report in the app of a debug build only", () => {
    const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
    const uses = [...lib.matchAll(/^.*\bstart_check(?:::|;).*$/gm)];
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) {
      expect(gatedByDebugCfg(lib.slice(0, use.index))).toBe(true);
    }
  });
});
