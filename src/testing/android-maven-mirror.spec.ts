// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/** #1933: in CI, Gradle takes the artifacts of Maven Central from Google's mirror first. */
const root = resolve(__dirname, "../..");
const read = (file: string) => readFileSync(resolve(root, file), "utf8");
const SCRIPT = "scripts/android/maven-mirror.init.gradle.kts";
const INSTALL = `install -D -m 644 -t "$HOME/.gradle/init.d" ${SCRIPT}`;

interface Workflow {
  jobs: Record<string, { steps: { run?: string }[] }>;
}

describe.each([
  [".github/workflows/android.yml", "debug"],
  [".github/workflows/release.yml", "android"],
])("Maven mirror in %s", (file, job) => {
  const { jobs } = parse(read(file)) as Workflow;

  it("installs the init script before the Android build", () => {
    const runs = jobs[job].steps.map((s) => s.run ?? "");
    const install = runs.indexOf(INSTALL);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(install).toBeLessThan(runs.findIndex((run) => run.includes("tauri android build")));
  });

  it("installs it in no other job", () => {
    const others = Object.entries(jobs).filter(([name]) => name !== job);
    expect(others.filter(([, other]) => JSON.stringify(other).includes(SCRIPT))).toEqual([]);
  });
});

describe("Maven mirror init script", () => {
  const script = read(SCRIPT);

  it("names Google's mirror of Maven Central", () => {
    expect(script).toContain('"https://maven-central.storage-download.googleapis.com/maven2/"');
  });

  // Without it the line that adds the mirror would end the default plugin repository, also of buildSrc.
  it("keeps the Plugin Portal behind the mirror for plugins", () => {
    expect(script).toMatch(
      /pluginManagement\.repositories \{\s+mirrorFirst\(\)\s+(\/\/.*\s+)?gradlePluginPortal\(\)/,
    );
    expect(script).toContain("buildscript.repositories.mirrorFirst()");
  });

  // beforeProject runs after the root build file has declared the repositories of the subprojects.
  it("adds the mirror to the projects when they are created", () => {
    expect(script).toMatch(
      /gradle\.allprojects \{\s+buildscript\.repositories\.mirrorFirst\(\)\s+repositories\.mirrorFirst\(\)\s+\}/,
    );
    expect(script).not.toContain("gradle.beforeProject");
  });

  it("changes nothing for a local build: no Gradle file of the app applies it", () => {
    for (const file of ["settings.gradle", "build.gradle.kts", "buildSrc/build.gradle.kts"]) {
      expect(read(`src-tauri/gen/android/${file}`), file).not.toContain("maven-mirror");
    }
  });
});
