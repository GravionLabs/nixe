import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #1607: Renovate ran on Mondays only, so a security fix waited up to a week and the lock file
 * maintenance ran only when the 1st of a month was a Monday.
 */
describe("schedule of Renovate", () => {
  const workflow = readFileSync(".github/workflows/renovate.yml", "utf8");
  const config = readFileSync(".github/renovate.json5", "utf8");

  it("the workflow runs every day", () => {
    const crons = [...workflow.matchAll(/^ +- cron: "([^"]+)"/gm)].map((m) => m[1]!);
    expect(crons).toEqual(["0 3-4 * * *"]);
  });

  it("security fixes come at any time, other updates on Monday", () => {
    expect(config).toMatch(/vulnerabilityAlerts: \{[^}]*schedule: \["at any time"\]/);
    expect(config).toMatch(/^ {2}schedule: \["before 6am on monday"\]/m);
  });

  // Renovate reads day of month and weekday of a cron schedule as "both": days 1-7 and Monday.
  it("the lock file maintenance is on the first Monday of the month", () => {
    expect(config).toMatch(/lockFileMaintenance: \{[^}]*schedule: \["\* 0-5 1-7 \* 1"\]/);
  });
});

/**
 * #1836: the pull request with all non-major updates could not pass. Renovate raised crates that have to
 * match what Tauri fixes, and the site could not install a helix release younger than 7 days.
 */
describe("updates of Renovate that can be installed", () => {
  // JSON5 with comments on lines of their own is, without them, a YAML flow mapping.
  const config = parse(
    readFileSync(".github/renovate.json5", "utf8").replace(/^\s*\/\/.*$/gm, ""),
  ) as {
    enabledManagers: string[];
    postUpdateOptions?: string[];
    vulnerabilityAlerts: Record<string, unknown>;
    packageRules: { matchManagers?: string[]; matchPackageNames?: string[]; enabled?: boolean }[];
  };

  it("only Tauri, what follows it and the lint and format tools are not updated", () => {
    expect(config.packageRules.filter((rule) => rule.enabled === false)).toEqual([
      {
        matchManagers: ["cargo"],
        matchPackageNames: [
          "tauri",
          "wry",
          "tao",
          "webkit2gtk",
          "javascriptcore-rs",
          "gtk",
          "cairo-rs",
          "objc2",
          "objc2-*",
          "block2",
          "webview2-com",
          "windows-core",
        ],
        enabled: false,
      },
      // #1966: `tauri build` wants them at the minor version of the crate `tauri`.
      {
        matchManagers: ["npm"],
        matchPackageNames: ["@tauri-apps/api", "@tauri-apps/cli"],
        enabled: false,
      },
      // #1939: a new version formats or lints differently and holds back every other update of the group.
      {
        matchManagers: ["npm"],
        matchPackageNames: ["oxfmt", "oxlint", "oxlint-tsgolint"],
        enabled: false,
      },
    ]);
  });

  // #1969: without the wrapper command an update kept the old checksum, so the wrapper is raised by hand.
  it("the Gradle wrapper is not updated, the Android build libraries are", () => {
    expect(config.enabledManagers).not.toContain("gradle-wrapper");
    expect(config.enabledManagers).toContain("gradle");
  });

  // #1966: the lock file maintenance ignores the rules above, so the manifests hold the minor version.
  it("the manifests allow patch releases of Tauri only", () => {
    const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const crate = /^tauri = \{ version = "~(\d+\.\d+)\./m.exec(
      readFileSync("src-tauri/Cargo.toml", "utf8"),
    )?.[1];

    expect(crate).toBeDefined();
    for (const range of [
      manifest.dependencies["@tauri-apps/api"],
      manifest.devDependencies["@tauri-apps/cli"],
    ]) {
      expect(range?.startsWith(`~${crate}.`), range).toBe(true);
    }
  });

  // #1938: without it an update leaves two versions of a shared dependency in the lockfile.
  it("the lockfile is deduped after an update", () => {
    expect(config.postUpdateOptions).toEqual(["pnpmDedupe"]);
  });

  // Renovate forces `vulnerabilityAlerts` on a security fix: `enabled: true` there beats the rule.
  it("a security fix does not enable them again", () => {
    expect(config.vulnerabilityAlerts).not.toHaveProperty("enabled");
  });

  it("the app and the site exempt the same own packages from the wait", () => {
    const own = (path: string) =>
      (
        parse(readFileSync(path, "utf8")) as { minimumReleaseAgeExclude: string[] }
      ).minimumReleaseAgeExclude.filter((name) => name.startsWith("@gravionlabs/"));

    expect(own("pnpm-workspace.yaml")).toEqual(["@gravionlabs/helix-*"]);
    expect(own("site/pnpm-workspace.yaml")).toEqual(own("pnpm-workspace.yaml"));
  });
});
