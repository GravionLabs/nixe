#!/usr/bin/env node
// Start check of the built app (#1950), run by the `start-check` job of ci.yml on Linux: the app
// opens a copy of `fixtures/vault` and has to report that the vault is open and `Index.md` is
// rendered, without a CSP violation.
//
//   pnpm tauri build --debug --no-bundle
//   node scripts/start-check-e2e.mjs src-tauri/target/debug/nixe
//
// On Linux it needs a display and a session bus (`dbus-run-session -- xvfb-run -a node ...`). Only a
// debug build reports (`src-tauri/src/start_check.rs`).
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { argv, env, exit, platform } from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Longer than the time the page waits for the note (`start_check/page.js`). */
const TIMEOUT_MS = 120_000;
const LOG_LINES = 40;
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "vault");
/** Plain text of `Index.md`: its heading and its last line. */
const TEXT = ["Vault index", "nor in a fence"];

/** Runs the app until it ends or the time limit stops it, with its whole process group. */
function run(binary, args, options, timeoutMs) {
  return new Promise((done) => {
    const own = platform !== "win32";
    const child = spawn(binary, args, { ...options, detached: own, stdio: "inherit" });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (own) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // It ended in this moment.
      }
    }, timeoutMs);
    const end = (result) => {
      clearTimeout(timer);
      done({ timedOut, ...result });
    };
    child.on("error", (error) => end({ error }));
    child.on("exit", (status, signal) => end({ status, signal }));
  });
}

/** The reason why the run failed, `null` when it passed. */
function failure(result, file, vault, timeoutMs) {
  if (result.error) return `the app did not start: ${result.error.message}`;
  const limit = `${timeoutMs / 1000} s`;
  if (!existsSync(file)) {
    if (result.timedOut) return `no report within ${limit}; the app was stopped`;
    return `the app ended without a report (exit ${result.status ?? result.signal})`;
  }
  const report = JSON.parse(readFileSync(file, "utf8"));
  if (report.violations.length > 0) return `CSP violations:\n  ${report.violations.join("\n  ")}`;
  if (report.missing.length > 0) return `missing: ${report.missing.join(", ")}`;
  if (report.vault !== vault) return `the open vault is ${report.vault}, not ${vault}`;
  if (report.note !== `${vault}/Index.md`) return `the open note is ${report.note}, not Index.md`;
  const absent = TEXT.filter((text) => !report.text.includes(text));
  if (absent.length > 0) return `the note is rendered without ${JSON.stringify(absent)}`;
  if (result.timedOut) return `the app did not quit within ${limit}; it was stopped`;
  if (result.status !== 0) return `the app ended with exit ${result.status ?? result.signal}`;
  return null;
}

/** The last lines of every `nixe.log` below the folder; its place depends on the platform. */
function logTail(work) {
  const logs = readdirSync(work, { recursive: true }).filter((name) => name.endsWith("nixe.log"));
  if (logs.length === 0) return "no nixe.log was written";
  return logs
    .map((name) => {
      const lines = readFileSync(join(work, name), "utf8").trimEnd().split("\n");
      return `last lines of ${name}:\n${lines.slice(-LOG_LINES).join("\n")}`;
    })
    .join("\n");
}

export async function main(binary, { timeoutMs = TIMEOUT_MS } = {}) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), "nixe-start-e2e-")));
  try {
    const vault = join(work, "vault");
    const file = join(work, "result.json");
    cpSync(FIXTURE, vault, { recursive: true });
    const home = join(work, "home");
    mkdirSync(home);
    const result = await run(
      binary,
      [vault],
      {
        cwd: work,
        env: {
          ...env,
          // The check must not touch the app data of whoever runs it.
          HOME: home,
          XDG_DATA_HOME: join(work, "data"),
          XDG_CONFIG_HOME: join(work, "config"),
          XDG_CACHE_HOME: join(work, "cache"),
          NIXE_START_E2E: file,
        },
      },
      timeoutMs,
    );
    const reason = failure(result, file, vault.replaceAll("\\", "/"), timeoutMs);
    if (reason !== null) throw new Error(`${reason}\n${logTail(work)}`);
    console.log("ok");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(argv[1] ?? "").href) {
  const [binary] = argv.slice(2);
  if (!binary) {
    console.error("usage: node scripts/start-check-e2e.mjs <nixe binary>");
    exit(2);
  }
  await main(resolve(binary)).catch((error) => {
    console.error(`start check failed: ${error.message}`);
    exit(1);
  });
}
