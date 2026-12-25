// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

/** #1933: a temporary refusal of a Maven repository does not fail the Android build. */
const script = resolve(__dirname, "../../scripts/android/build-with-retry.mts");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const refusal = (status: string) =>
  `> Could not GET 'https://repo.maven.apache.org/maven2/a/b.pom'. Received status code ${status} from server: no`;

/** One attempt of the fake build: what it writes and how it ends. The last one repeats. */
interface Outcome {
  code: number;
  stdout?: string[];
  stderr?: string[];
}

const ok: Outcome = { code: 0, stdout: ["BUILD SUCCESSFUL"] };
const refused = (status: string, code = 1): Outcome => ({ code, stderr: [refusal(status)] });

function run(outcomes: Outcome[]) {
  const dir = mkdtempSync(join(tmpdir(), "nixe-retry-"));
  dirs.push(dir);
  const build = join(dir, "build.cjs");
  const log = join(dir, "attempts");
  writeFileSync(
    build,
    `const fs = require("node:fs");
const [log, ...args] = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify(args) + "\\n");
const outcomes = ${JSON.stringify(outcomes)};
const number = fs.readFileSync(log, "utf8").trim().split("\\n").length;
const outcome = outcomes[Math.min(number, outcomes.length) - 1];
for (const stream of ["stdout", "stderr"]) {
  for (const part of outcome[stream] ?? []) process[stream].write(part);
}
process.exitCode = outcome.code;
`,
  );
  const result = spawnSync(process.execPath, [script, process.execPath, build, log, "--ci"], {
    encoding: "utf8",
    env: { ...process.env, ANDROID_BUILD_RETRY_WAIT_SECONDS: "0.01" },
  });
  const attempts = readFileSync(log, "utf8").trim().split("\n");
  const warnings = result.stdout.split("\n").filter((line) => line.startsWith("::warning::"));
  return { ...result, attempts, warnings };
}

describe("Android build with retry", () => {
  it("runs a successful build once, with its arguments", () => {
    const result = run([ok]);
    expect(result.status).toBe(0);
    expect(result.attempts).toEqual(['["--ci"]']);
    expect(result.warnings).toEqual([]);
    expect(result.stdout).toContain("BUILD SUCCESSFUL");
  });

  it.each(["429", "500", "502", "503"])("repeats after a %s, then succeeds", (status) => {
    const result = run([refused(status), ok]);
    expect(result.status).toBe(0);
    expect(result.attempts).toEqual(['["--ci"]', '["--ci"]']);
    expect(result.warnings).toEqual([
      `::warning::a repository answered with ${status}; attempt 2 of 3 starts in 0.01 s`,
    ]);
    expect(result.stderr).toContain(refusal(status));
    expect(result.stdout).toContain("BUILD SUCCESSFUL");
  });

  it("stops after 3 attempts, with growing waits and the exit code of the last one", () => {
    const result = run([refused("429", 1), refused("429", 1), refused("429", 7)]);
    expect(result.status).toBe(7);
    expect(result.attempts).toHaveLength(3);
    expect(result.warnings).toEqual([
      "::warning::a repository answered with 429; attempt 2 of 3 starts in 0.01 s",
      "::warning::a repository answered with 429; attempt 3 of 3 starts in 0.03 s",
    ]);
    expect(result.stderr.split(refusal("429"))).toHaveLength(4);
  });

  // The build writes the second part only after the script passed the first one on: two chunks.
  it("sees a refusal on stdout that arrives in two parts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-retry-"));
    dirs.push(dir);
    const message = refusal("429");
    const at = message.indexOf("status code") + 3;
    const build = `const fs = require("node:fs");
if (!fs.existsSync("ran")) {
  fs.writeFileSync("ran", "");
  process.exitCode = 1;
  process.stdout.write(${JSON.stringify(message.slice(0, at))});
  process.stdin.once("data", () => {
    process.stdout.write(${JSON.stringify(message.slice(at))});
    process.stdin.destroy();
  });
}`;
    const env = { ...process.env, ANDROID_BUILD_RETRY_WAIT_SECONDS: "0.01" };
    const child = spawn(process.execPath, [script, process.execPath, "-e", build], {
      cwd: dir,
      env,
    });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (out === "") child.stdin.write("go");
      out += chunk.toString();
    });
    const status = await new Promise((done) => child.on("close", done));
    expect(status).toBe(0);
    expect(out).toContain("::warning::a repository answered with 429; attempt 2 of 3");
  });

  it.each([
    ["a compile error", "e: MainActivity.kt:3:1 Unresolved reference"],
    ["a missing dependency", refusal("404")],
    ["a wrong checksum", "Dependency verification failed for configuration ':classpath'"],
    ["a number that is no status", "compiled 429 files, 503 classes"],
  ])("does not repeat %s", (_name, output) => {
    const result = run([{ code: 3, stderr: [output] }, ok]);
    expect(result.status).toBe(3);
    expect(result.attempts).toHaveLength(1);
    expect(result.warnings).toEqual([]);
    expect(result.stderr).toContain(output);
  });

  it("does not repeat a successful build that shows a refusal", () => {
    const result = run([refused("429", 0)]);
    expect(result.status).toBe(0);
    expect(result.attempts).toHaveLength(1);
  });

  it("waits 60 s before the second attempt unless told otherwise", async () => {
    const env = { ...process.env, ANDROID_BUILD_RETRY_WAIT_SECONDS: "" };
    const build = `console.error(${JSON.stringify(refusal("429"))}); process.exitCode = 1;`;
    const child = spawn(process.execPath, [script, process.execPath, "-e", build], { env });
    try {
      let out = "";
      await new Promise<void>((done, fail) => {
        child.on("close", () => fail(new Error(`ended without a wait: ${out}`)));
        child.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString();
          if (/::warning::.*\n/.test(out)) done();
        });
      });
      expect(out).toContain("attempt 2 of 3 starts in 60 s");
    } finally {
      child.kill();
    }
  });

  // As a daemon that inherits the output: the script ends although the pipe stays open.
  it("ends when the build leaves a process behind that holds its output", async () => {
    const build = `require("node:child_process")
  .spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: "inherit", detached: true })
  .unref();`;
    const child = spawn(process.execPath, [script, process.execPath, "-e", build]);
    try {
      expect(await new Promise((done) => child.on("exit", done))).toBe(0);
    } finally {
      // Ends the process left behind, which reads this pipe.
      child.stdin.end();
    }
  });

  it("fails on a command that does not exist, without a repeat", () => {
    const result = spawnSync(process.execPath, [script, "nixe-no-such-command"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(127);
    expect(result.stderr).toContain("nixe-no-such-command");
    expect(result.stdout).not.toContain("::warning::");
  });

  it("fails without a command", () => {
    expect(spawnSync(process.execPath, [script]).status).toBe(2);
  });

  // A change to the script has to run the debug build, on a pull request and on release/next.
  it("is in the path filter of android.yml", () => {
    const file = resolve(__dirname, "../../.github/workflows/android.yml");
    const { on } = parse(readFileSync(file, "utf8")) as {
      on: Record<"push" | "pull_request", { paths: string[] }>;
    };
    for (const event of [on.push, on.pull_request]) {
      expect(event.paths).toContain("scripts/android/build-with-retry.mts");
    }
  });
});
