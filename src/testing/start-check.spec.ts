import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { main } from "../../scripts/start-check-e2e.mjs";

/**
 * #1950: `scripts/start-check-e2e.mjs` against a stand-in for the app. The real app runs in the
 * `start-check` job of ci.yml.
 */
describe.skipIf(process.platform === "win32")("start check script", () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A program that runs `body`, with `vault` and `report(changes)` to write the result file. */
  const app = (body: string): { binary: string; seen: string } => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-start-spec-"));
    dirs.push(dir);
    const binary = join(dir, "app.cjs");
    const seen = join(dir, "seen.json");
    writeFileSync(
      binary,
      `#!/usr/bin/env node
const fs = require("node:fs");
const env = process.env;
const vault = process.argv[2];
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({
  vault, pid: process.pid, index: fs.readFileSync(vault + "/Index.md", "utf8"),
  dirs: [env.HOME, env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_CACHE_HOME, env.NIXE_START_E2E],
}));
const log = env.XDG_DATA_HOME + "/dev.nixe.app/logs";
fs.mkdirSync(log, { recursive: true });
fs.writeFileSync(log + "/nixe.log", "first line\\n" + "x\\n".repeat(60) + "last line of the log\\n");
const report = (changes) => fs.writeFileSync(env.NIXE_START_E2E, JSON.stringify({
  vault, note: vault + "/Index.md", text: "Vault index\\n... nor in a fence", missing: [], violations: [],
  ...changes,
}));
${body}
`,
    );
    chmodSync(binary, 0o755);
    return { binary, seen };
  };
  const seenBy = (seen: string) =>
    JSON.parse(readFileSync(seen, "utf8")) as {
      vault: string;
      pid: number;
      index: string;
      dirs: string[];
    };

  it("passes for a full report, with everything in a temporary folder that it removes", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { binary, seen } = app("report({});");
    await main(binary);
    const { vault, index, dirs: used } = seenBy(seen);
    expect(index).toContain("# Vault index");
    const work = dirname(vault);
    for (const dir of used) expect(dirname(dir)).toBe(work);
    expect(existsSync(work)).toBe(false);
  });

  it.each([
    ["a CSP violation", 'report({ violations: ["img-src blocked http://x"] });', "img-src blocked"],
    ["something missing", 'report({ missing: ["an open note"] });', "missing: an open note"],
    ["another vault", 'report({ vault: "/other" });', "the open vault is /other"],
    ["another note", 'report({ note: vault + "/Note.md" });', "not Index.md"],
    ["a note without its text", 'report({ text: "Vault index" });', "nor in a fence"],
    ["an app that ends without a report", "process.exit(3);", "without a report (exit 3)"],
    ["an exit code after the report", "report({}); process.exit(4);", "with exit 4"],
  ])("fails for %s, with the last lines of the log", async (_, body, reason) => {
    const { binary, seen } = app(body);
    const error = await main(binary).then(
      () => "passed",
      (e: Error) => e.message,
    );
    expect(error).toContain(reason);
    expect(error).toContain("last line of the log");
    expect(error).not.toContain("first line");
    expect(existsSync(dirname(seenBy(seen).vault))).toBe(false);
  });

  it.each([
    ["without a report", "", "no report within"],
    ["after its report", "report({});", "did not quit within"],
  ])("stops an app that hangs %s", async (_, before, reason) => {
    const { binary, seen } = app(`${before} require("node:net").createServer().listen(0);`);
    await expect(main(binary, { timeoutMs: 2000 })).rejects.toThrow(reason);
    const { pid } = seenBy(seen);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"));
  });
});
