import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/** #1529: the wizard that creates the Android release keystore and sets its secrets. */
describe("android keystore wizard", () => {
  const root = resolve(__dirname, "../..");
  const file = resolve(root, "scripts/android/keystore-wizard.sh");
  const script = readFileSync(file, "utf8");
  const stages = script.slice(script.indexOf("# END wizard library"));
  const releasing = readFileSync(resolve(root, "docs/releasing.md"), "utf8");
  const android = readFileSync(resolve(root, "docs/android.md"), "utf8");
  const workflow = readFileSync(resolve(root, ".github/workflows/release.yml"), "utf8");
  const signing = (
    parse(workflow) as { jobs: { android: { steps: { name?: string; run?: string }[] } } }
  ).jobs.android.steps.find((s) => s.name === "Sign the APK")!.run!;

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

  // #1914: a repository secret would be readable from every branch.
  it("sets the secrets in the environment signing", () => {
    expect(stages).toMatch(/^SECRET_ENV=signing$/m);
    expect(script).toContain('gh secret set "$name" ${SECRET_ENV:+--env "$SECRET_ENV"}');
  });

  it("documents every name it sets", () => {
    for (const name of [...SECRETS, "ANDROID_CERT_SHA256"]) {
      expect(releasing).toContain(`\`${name}\``);
    }
  });

  it("passes alias and passwords as the signing step of the release reads them", () => {
    expect(signing).toContain('--ks-key-alias "$ANDROID_KEY_ALIAS"');
    expect(signing).toContain("--ks-pass env:ANDROID_KEYSTORE_PASSWORD");
    expect(signing).toContain("--key-pass env:ANDROID_KEY_PASSWORD");
    expect(signing).toContain(`printf '%s' "$ANDROID_KEYSTORE" | base64 --decode`);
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
