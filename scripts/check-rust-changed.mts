// The Rust steps of `pnpm check:changed`, a `checks` entry of `.agents/config.json`. The gate runs every
// entry on every run, so this script decides itself: it does nothing unless a file under `src-tauri/`
// differs from the base. A pass prints nothing; a failed step prints its output and the exit is 1.
// Base, as the gate: --base=<ref>, else $DELIVER_BASE, else `deliver.base` of `.agents/config.json`,
// else origin/release/next.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const DIR = "src-tauri";
const MANIFEST = ["--manifest-path", `${DIR}/Cargo.toml`];

function git(...args: string[]): string {
  const r = spawnSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

// A bare branch name means the remote one: the local branch is missing or stale.
function remoteFirst(ref: string): string {
  const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${ref}`]);
  return r.status === 0 ? `origin/${ref}` : ref;
}

function configBase(): string | undefined {
  if (!existsSync(".agents/config.json")) return undefined;
  const config = JSON.parse(readFileSync(".agents/config.json", "utf8")) as {
    deliver?: { base?: string };
  };
  return config.deliver?.base;
}

function baseRef(argv: string[]): string {
  const flag = argv.find((a) => a.startsWith("--base="));
  if (flag) return flag.slice("--base=".length);
  const named = process.env["DELIVER_BASE"]?.trim() || configBase();
  return named ? remoteFirst(named) : "origin/release/next";
}

/** True when a changed, deleted or untracked file lies under `src-tauri/`. */
function rustChanged(base: string): boolean {
  const mergeBase = git("merge-base", base, "HEAD");
  // --no-renames: a file moved out of src-tauri/ counts as deleted there.
  const changed = git("diff", "--name-only", "--no-renames", mergeBase, "--", DIR);
  return changed !== "" || git("ls-files", "--others", "--exclude-standard", "--", DIR) !== "";
}

function steps(): string[][] {
  return [
    ["fmt", ...MANIFEST, "--check"],
    ["clippy", ...MANIFEST, "--all-targets", "--", "-D", "warnings"],
    // --manifest-path is an option of `cargo deny`, not of its `check`.
    ...(existsSync(`${DIR}/deny.toml`) ? [["deny", ...MANIFEST, "check"]] : []),
    ["test", ...MANIFEST],
  ];
}

function main(): number {
  if (!rustChanged(baseRef(process.argv.slice(2)))) return 0;
  let status = 0;
  for (const args of steps()) {
    const r = spawnSync("cargo", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0) continue;
    status = 1;
    console.log(`=== cargo ${args[0]}: FAILED ===`);
    console.log(`${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`.trimEnd());
  }
  return status;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`check-rust-changed: ${(error as Error).message}`);
  process.exitCode = 2;
}
