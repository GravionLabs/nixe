// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ALL, INSTALLER_FILES, installersFor } from "../../scripts/installers.mts";

/** #2051: installers are built for a release, for a change of how the app is packed, and on request. */
const ROOT = resolve(__dirname, "../..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const RELEASE = ".github/workflows/release.yml";
const release = read(RELEASE);

interface Job {
  if?: string;
  needs?: string[];
  strategy?: { matrix: { include: unknown } };
  steps: {
    uses?: string;
    if?: string;
    run?: string;
    shell?: string;
    env?: Record<string, string>;
    with?: Record<string, string>;
  }[];
}
interface Workflow {
  on: { pull_request: { branches?: string[]; types?: string[]; paths?: string[] } };
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
}

const NOTHING = { platforms: [], android: false, extension: false };
const systems = (files: string[]) =>
  installersFor(files, release, release).platforms.map(({ platform }) => platform);

describe("the installers of a pull request", () => {
  it("are none for a change that is not about packing", () => {
    const files = [
      "src/app/app.ts",
      "src-tauri/src/lib.rs",
      "src-tauri/Cargo.toml",
      "package.json",
      "docs/releasing.md",
    ];
    expect(installersFor(files, release, release)).toEqual(NOTHING);
  });

  it("are those of Windows for a file of its installer", () => {
    expect(installersFor(["src-tauri/windows/installer-hooks.nsh"], release, release)).toEqual({
      ...NOTHING,
      platforms: [{ platform: "windows-latest", args: "" }],
    });
  });

  it.each(["src-tauri/tauri.conf.json", "src-tauri/tauri.release.conf.json"])(
    "are all of them for %s",
    (file) => {
      expect(installersFor([file, "src-tauri/windows/keep-install-dir.wxs"], "", "")).toEqual(ALL);
    },
  );

  it("are the four of the desktop for an icon, and the APK for its own config", () => {
    expect(systems(["src-tauri/icons/icon.ico"])).toHaveLength(4);
    expect(installersFor(["src-tauri/tauri.android.conf.json"], "", "")).toEqual({
      ...NOTHING,
      android: true,
    });
  });

  it.each([
    ["build", "tauri-apps/tauri-action@"],
    ["android", "pnpm tauri android build"],
    ["extension", "pnpm --filter nixe-extension build"],
  ])("are all of them for a change of the job %s of the workflow", (_, text) => {
    expect(release).toContain(text);
    expect(installersFor([RELEASE], release, release.replace(text, `${text} `))).toEqual(ALL);
  });

  it.each([
    ["another job", "Close the issues delivered by the release"],
    ["a comment of a building job", "# Reads the pinned toolchain"],
  ])("are none for a change of %s of the workflow", (_, text) => {
    expect(release).toContain(text);
    expect(installersFor([RELEASE], release, release.replaceAll(text, `${text} `))).toEqual(
      NOTHING,
    );
  });
});

describe("scripts/installers.mts", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** The output for a merge commit that changes `file`. */
  const run = (event: string, file: string): string[] => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-installers-"));
    dirs.push(dir);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: dir,
        stdio: ["ignore", "ignore", "pipe"],
      });
    const write = (path: string, content: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    };
    git("init", "-q", "-b", "next");
    write(RELEASE, release);
    git("add", ".");
    git("commit", "-qm", "base");
    git("checkout", "-qb", "topic");
    write(file, "changed\n");
    git("add", ".");
    git("commit", "-qm", "topic");
    git("checkout", "-q", "next");
    // On the base since the branch: not a change of the pull request.
    write("src-tauri/tauri.conf.json", "{}\n");
    git("add", ".");
    git("commit", "-qm", "other");
    git("merge", "-q", "--no-ff", "-m", "merge", "topic");
    return execFileSync("node", [join(ROOT, "scripts/installers.mts")], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, EVENT: event },
    })
      .trim()
      .split("\n");
  };

  it("reads the files of a pull request from its merge commit", () => {
    expect(run("pull_request", "src-tauri/windows/hooks.nsh")).toEqual([
      'platforms=[{"platform":"windows-latest","args":""}]',
      "android=false",
      "extension=false",
    ]);
    expect(run("pull_request", "README.md")[0]).toBe("platforms=[]");
  });

  it.each(["push", "workflow_dispatch"])("chooses everything for %s", (event) => {
    expect(run(event, "README.md")).toEqual([
      `platforms=${JSON.stringify(ALL.platforms)}`,
      "android=true",
      "extension=true",
    ]);
  });
});

describe("release.yml", () => {
  const { on, jobs } = parse(release) as Workflow;
  const ON_MAIN = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

  it("starts for a pull request only on the files of the list", () => {
    expect(on.pull_request).toEqual({
      branches: ["main", "release/**"],
      paths: Object.keys(INSTALLER_FILES),
    });
  });

  // Its difference holds everything since the last release; without this job the building ones are skipped.
  it("builds nothing for the release pull request", () => {
    expect(jobs["determine-version"].if).toBe(
      "${{ !(github.head_ref == 'release/next' || startsWith(github.head_ref, 'partition/release-')) }}",
    );
    for (const id of ["build", "android", "extension"]) {
      expect(jobs[id].needs).toContain("determine-version");
      expect(jobs[id].if).toContain("needs.determine-version.result == 'success'");
    }
  });

  // The default shell has no pipefail: `| tee` would hide that the script failed.
  it("fails when the script fails", () => {
    const step = jobs["determine-version"].steps.find(({ run }) => run?.includes("installers.mts"));
    expect(step?.shell).toBe("bash");
  });

  it("builds what the script chose, on main only after the tests and the draft", () => {
    expect(jobs["build"].strategy?.matrix.include).toBe(
      "${{ fromJSON(needs.determine-version.outputs.platforms) }}",
    );
    expect(jobs["build"].if).toContain("outputs.platforms != '[]'");
    expect(jobs["android"].if).toContain("outputs.android == 'true'");
    expect(jobs["extension"].if).toContain("outputs.extension == 'true'");
    for (const id of ["build", "android", "extension"]) {
      expect(jobs[id].if).toContain(
        "needs.draft.result == (github.event_name == 'push' && 'success' || 'skipped')",
      );
    }
    expect(jobs["draft"].needs).toContain("test");
    expect(jobs["draft"].if).toBe(ON_MAIN);
    expect(jobs["test"].if).toBe(ON_MAIN);
  });

  // The image sets the oldest Linux the installers run on (#1979): changing it is a decision, not an update.
  it("builds the Linux installers on ubuntu-24.04", () => {
    expect(ALL.platforms.filter(({ platform }) => platform.startsWith("ubuntu"))).toEqual([
      { platform: "ubuntu-24.04", args: "" },
    ]);
    expect(jobs["build"].steps.map((step) => step.if)).toContain(
      "matrix.platform == 'ubuntu-24.04'",
    );
  });

  it("gives the build the token of the run only to publish", () => {
    const step = jobs["build"].steps.find(({ uses }) => uses?.startsWith("tauri-apps/"));
    expect(step?.env?.["GITHUB_TOKEN"]).toBe(
      "${{ env.PUBLISH == 'true' && secrets.GITHUB_TOKEN || '' }}",
    );
  });

  it("keeps the files of a run that publishes nothing", () => {
    const kept = (id: string) =>
      jobs[id].steps.filter(({ uses }) => uses?.startsWith("actions/upload-artifact@"));
    expect(kept("build").map((s) => s.if)).toEqual(["env.PUBLISH != 'true'"]);
    expect(kept("android").map((s) => s.if)).toEqual(["env.SIGN_ANDROID != 'true'"]);
    expect(kept("extension").map((s) => s.if)).toEqual(["github.event_name != 'push'"]);
    for (const id of ["build", "android", "extension"]) {
      expect(kept(id)[0].with?.["if-no-files-found"]).toBe("error");
    }
  });
});

describe("the label build:installers", () => {
  const { on, concurrency, jobs } = parse(
    read(".github/workflows/installers-label.yml"),
  ) as Workflow;

  it("starts release.yml by hand, once, and no other label does anything", () => {
    expect(on.pull_request).toEqual({ types: ["labeled"] });
    expect(Object.keys(jobs)).toEqual(["request"]);
    expect(jobs["request"].if).toBe("github.event.label.name == 'build:installers'");
    expect(jobs["request"].steps[0].run).toContain("gh workflow run release.yml");
  });

  it("shares no concurrency group with a push or another label, and cancels nothing", () => {
    expect(concurrency.group).toMatch(/^installers-label-.*github\.event\.label\.name/);
    expect(concurrency["cancel-in-progress"]).toBe(false);
  });
});
