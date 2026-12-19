import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** #1529: the wizard that creates the Android release keystore and sets its secrets. */
describe("android keystore wizard", () => {
  const root = resolve(__dirname, "../..");
  const file = resolve(root, "scripts/android/keystore-wizard.sh");
  const script = readFileSync(file, "utf8");
  const stages = script.slice(script.indexOf("# END wizard library"));
  const releasing = readFileSync(resolve(root, "docs/releasing.md"), "utf8");
  const android = readFileSync(resolve(root, "docs/android.md"), "utf8");
  const gradle = readFileSync(resolve(root, "src-tauri/gen/android/app/build.gradle.kts"), "utf8");

  const SECRETS = [
    "ANDROID_KEYSTORE",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
  ];
  const hasShellcheck = spawnSync("shellcheck", ["--version"]).status === 0;

  it("parses with bash -n", () => {
    expect(spawnSync("bash", ["-n", file], { encoding: "utf8" }).stderr).toBe("");
  });

  it.skipIf(!hasShellcheck)("passes shellcheck", () => {
    const result = spawnSync("shellcheck", [file], { encoding: "utf8" });
    expect(result.stdout).toBe("");
    expect(result.status).toBe(0);
  });

  it("sets exactly the four secrets and the fingerprint variable", () => {
    const secrets = [...stages.matchAll(/^set_secret (\w+)/gm)].map((m) => m[1]);
    const vars = [...stages.matchAll(/^set_var (\w+)/gm)].map((m) => m[1]);
    expect(secrets).toEqual(SECRETS);
    expect(vars).toEqual(["ANDROID_CERT_SHA256"]);
  });

  it("documents every name it sets", () => {
    for (const name of [...SECRETS, "ANDROID_CERT_SHA256"]) {
      expect(releasing).toContain(`\`${name}\``);
    }
  });

  it("passes the passwords as the Gradle signing config reads them", () => {
    for (const name of ["ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD"]) {
      expect(gradle).toContain(`System.getenv("${name}")`);
    }
  });

  it("never puts a password on a command line", () => {
    expect(stages).not.toMatch(/-(store|key)pass\s/);
    expect(stages).toMatch(/-storepass:env KEYSTORE_PASSWORD/);
    expect(stages).not.toMatch(/gh secret set/);
    expect(stages).not.toMatch(/write_env/);
  });

  it("removes the keystore on every exit", () => {
    expect(stages).toMatch(/^trap cleanup EXIT$/m);
    expect(stages).toMatch(/WORK_DIR=\$\(mktemp -d\)\nchmod 700 "\$WORK_DIR"/);
  });

  it("lists the fingerprint of the variable format in android.md", () => {
    const section = android.slice(android.indexOf("### Verify the APK"));
    expect(section).toMatch(/^[0-9a-f]{64}$/m);
  });
});
