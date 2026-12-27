import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Runs the `filter` step of the `changes` job of ci.yml as CI runs it, with a stub `gh` that answers the file list of
 * the pull request, the diffs and the content of a file at the head.
 */
/** The text of ci.yml. */
export const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const script = (() => {
  const step = /^ {6}- id: filter\n(?: {8}.*\n|\n)*/m.exec(ci)![0];
  const run = /^ {8}run: \|\n((?: {10}.*\n|\n)*)/m.exec(step)![1];
  return run.replace(/^ {10}/gm, "");
})();

export interface Run {
  event?: string;
  /**
   * The changed files as `<status> <path>`, the old name of a rename as `previous <path>`; a bare path
   * is an edited file (`modified`). `null`: `gh` fails.
   */
  files: string[] | null;
  /** Files at the head commit; any other path is not found. */
  head?: Record<string, string>;
  /** The diffs of the changed files, as the API of a pull request shows them. */
  patches?: { filename: string; changes: number; patch?: string }[];
}

/** The outputs of the script for a run. */
export const filter = ({
  event = "pull_request",
  files,
  head = {},
  patches = [],
}: Run): Record<string, string> => {
  const dir = mkdtempSync(join(tmpdir(), "nixe-ci-changes-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const lines = files?.map((line) =>
    /^(added|modified|changed|removed|renamed|copied|previous) /.test(line)
      ? line
      : `modified ${line}`,
  );
  writeFileSync(join(dir, "files"), lines ? `${lines.join("\n")}\n` : "");
  for (const [path, content] of Object.entries(head)) {
    mkdirSync(dirname(join(dir, "head", path)), { recursive: true });
    writeFileSync(join(dir, "head", path), content);
  }
  writeFileSync(join(dir, "patches"), JSON.stringify(patches));
  const gh = [
    "#!/usr/bin/env bash",
    // The diffs (#2052) go through the jq filter of the workflow, the last argument.
    `if [[ "$*" == *.patch* ]]; then ${files ? "" : "exit 1; "}exec jq -r "\${@: -1}" '${dir}/patches'; fi`,
    'for a in "$@"; do',
    '  case "$a" in',
    `    repos/*/pulls/*/files) ${files ? `cat '${dir}/files'; exit 0` : "echo 'HTTP 502' >&2; exit 1"} ;;`,
    '    repos/*/contents/*) p="${a#repos/*/contents/}"; p="${p%%\\?ref=*}"',
    `      [ "\${a##*?ref=}" = head-sha ] && [ -f '${dir}/head/'"$p" ] && exec cat '${dir}/head/'"$p"`,
    "      echo 'HTTP 404: Not Found' >&2; exit 1 ;;",
    "  esac",
    "done",
    'echo "unexpected gh call: $*" >&2; exit 2',
  ].join("\n");
  writeFileSync(join(bin, "gh"), gh);
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(dir, "filter.sh"), script);
  const output = join(dir, "output");
  writeFileSync(output, "");
  try {
    execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(dir, "filter.sh")], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env["PATH"]}`,
        EVENT: event,
        REPO: "GravionLabs/nixe",
        PR: "1700",
        HEAD_SHA: "head-sha",
        GH_TOKEN: "token",
        GITHUB_OUTPUT: output,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    return Object.fromEntries(
      readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("=") as [string, string]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
