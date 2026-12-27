import { describe, expect, it } from "vitest";
import { ci, filter, type Run } from "../../test/helpers/ci-changes";

describe("ios and android outputs (#2052): the phone builds of a pull request", () => {
  const phones = (run: Run): string => {
    const { ios, android } = filter(run);
    return [ios === "true" && "ios", android === "true" && "android"].filter(Boolean).join(" ");
  };
  const diff = (filename: string, patch?: string, changes = 2): string =>
    phones({ files: [filename], patches: [{ filename, changes, patch }] });

  it.each([
    ["src-tauri/gen/apple/project.yml", "ios"],
    ["scripts/ios/export.sh", "ios"],
    ["src-tauri/tauri.ios.conf.json", "ios"],
    [".github/workflows/ios.yml", "ios"],
    ["src-tauri/gen/android/app/build.gradle.kts", "android"],
    ["scripts/android/build-with-retry.mts", "android"],
    ["scripts/android/maven-mirror.init.gradle.kts", "android"],
    ["src-tauri/tauri.android.conf.json", "android"],
    [".github/workflows/android.yml", "android"],
    ["src-tauri/src/gitsync.rs", ""],
    ["src-tauri/tauri.conf.json", ""],
    ["package.json", ""],
    ["pnpm-lock.yaml", ""],
    ["src-tauri/Cargo.lock", ""],
    ["src/app/app.ts", ""],
  ])("runs for %s: %s", (file, expected) => {
    expect(phones({ files: [file, "docs/README.md"] })).toBe(expected);
  });

  const at = (condition: string): string =>
    `@@ -1,3 +1,3 @@ fn a() {\n ${condition}\n-    old();\n+    new();`;
  it.each([
    ["#[cfg(mobile)]", "ios android"],
    ["#[cfg_attr(mobile, tauri::mobile_entry_point)]", "ios android"],
    ["if cfg!(mobile) {", "ios android"],
    ['#[cfg(target_os = "ios")]', "ios"],
    ['#[cfg(any(target_os = "macos", target_os = "ios"))]', "ios"],
    ['#[cfg(not(any(windows, target_os = "android")))]', "android"],
    ["#[cfg(desktop)]", ""],
    ["#[cfg(windows)]", ""],
    ["let mobile = call(mobile);", ""],
  ])("reads the condition beside the changed lines: %s runs %s", (condition, expected) => {
    expect(diff("src-tauri/src/lib.rs", at(condition))).toBe(expected);
  });

  it("reads the dependencies of a phone in Cargo.toml", () => {
    const patch = at("[target.'cfg(target_os = \"android\")'.dependencies]");
    expect(diff("src-tauri/Cargo.toml", patch)).toBe("android");
    expect(diff("src-tauri/Cargo.toml", at("[dependencies]"))).toBe("");
  });

  it("leaves out test code, and counts a diff that is too long to show", () => {
    expect(diff("src-tauri/src/credentials/tests.rs", at("#[cfg(mobile)]"))).toBe("");
    expect(diff("src-tauri/tests/it/a.rs", at("#[cfg(mobile)]"))).toBe("");
    expect(diff("src-tauri/src/lib.rs", undefined, 9000)).toBe("ios android");
    // A file that only moved.
    expect(diff("src-tauri/src/lib.rs", undefined, 0)).toBe("");
  });

  it.each(["ios", "android"])("calls %s.yml for its output, not required by ci", (phone) => {
    const job = new RegExp(`^ {2}${phone}:\\n(?: {3,}.*\\n)*`, "m").exec(ci)![0];
    expect(job).toContain(`    if: needs.changes.outputs.${phone} == 'true'\n`);
    expect(job).toContain(`    uses: ./.github/workflows/${phone}.yml\n`);
    expect(ci).toContain(`      ${phone}: \${{ steps.filter.outputs.${phone} }}\n`);
  });
});
