// Which installers a run of `.github/workflows/release.yml` builds (docs/releasing.md, "When installers are built").
//
// `node scripts/installers.mts`: a release and a run by hand build all of them. With EVENT=pull_request the files
// changed since the first parent of HEAD decide (the checkout of a pull request is its merge commit). Prints
// `platforms`, `android` and `extension` as lines for $GITHUB_OUTPUT.
import { execFileSync } from "node:child_process";
import { matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";

/** The rows of the matrix of the job `build`. */
const MAC_ARM = { platform: "macos-latest", args: "--target aarch64-apple-darwin" };
const MAC_INTEL = { platform: "macos-latest", args: "--target x86_64-apple-darwin" };
// The image of LINUX sets the oldest Linux the app runs on: its glibc and WebKitGTK are the minimum of the
// installers. The other jobs use a newer one. Change it only on purpose, with the oldest supported distributions in
// docs/releasing.md and site/download.md, and in the condition of the job `build` of release.yml (#1979).
const LINUX = { platform: "ubuntu-24.04", args: "" };
const WINDOWS = { platform: "windows-latest", args: "" };

export interface Installers {
  platforms: { platform: string; args: string }[];
  android: boolean;
  extension: boolean;
}

const DESKTOP = [MAC_ARM, MAC_INTEL, LINUX, WINDOWS];
export const ALL: Installers = { platforms: DESKTOP, android: true, extension: true };

const WORKFLOW = ".github/workflows/release.yml";
/** The jobs of the workflow that build. */
const BUILD_JOBS = ["build", "android", "extension"];

/**
 * The files that say how the app is packed, with the installers each one concerns. `paths` of release.yml names the
 * same files (`src/testing/installers.spec.ts`). Native code of the phones is not here: android.yml and ios.yml.
 */
export const INSTALLER_FILES: Record<string, Partial<Installers>> = {
  [WORKFLOW]: ALL,
  "src-tauri/tauri.conf.json": ALL,
  "src-tauri/tauri.release.conf.json": ALL,
  "src-tauri/icons/**": { platforms: DESKTOP },
  "src-tauri/windows/**": { platforms: [WINDOWS] },
  "src-tauri/tauri.android.conf.json": { android: true },
};

/** The text of the building jobs, without comments. */
function buildJobs(workflow: string): string {
  const code = workflow.replace(/^\s*#.*\n/gm, "");
  return code
    .slice(code.search(/^jobs:$/m))
    .split(/^(?= {2}[\w-]+:$)/m)
    .filter((job) => BUILD_JOBS.some((id) => job.startsWith(`  ${id}:\n`)))
    .join("");
}

/** The installers for the changed files; `before` and `after` are the two versions of the workflow. */
export function installersFor(files: string[], before: string, after: string): Installers {
  const concerned = files
    .filter((file) => file !== WORKFLOW || buildJobs(before) !== buildJobs(after))
    .flatMap((file) =>
      Object.entries(INSTALLER_FILES)
        .filter(([pattern]) => matchesGlob(file, pattern))
        .map(([, installers]) => installers),
    );
  return {
    platforms: DESKTOP.filter((row) => concerned.some(({ platforms }) => platforms?.includes(row))),
    android: concerned.some(({ android }) => android),
    extension: concerned.some(({ extension }) => extension),
  };
}

function main(): void {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
  const changed = () =>
    installersFor(
      // Without renames a moved file counts under both names.
      git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD").split("\0"),
      git("show", `HEAD^1:${WORKFLOW}`),
      git("show", `HEAD:${WORKFLOW}`),
    );
  const { platforms, android, extension } =
    process.env["EVENT"] === "pull_request" ? changed() : ALL;
  console.log(`platforms=${JSON.stringify(platforms)}`);
  console.log(`android=${android}`);
  console.log(`extension=${extension}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
