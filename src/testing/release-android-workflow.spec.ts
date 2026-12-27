import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}
interface Job {
  needs?: string[];
  if?: string;
  env?: Record<string, string>;
  steps: Step[];
}

/** #1530: the job android of release.yml builds, signs and attaches the APK. */
describe("android job of the release workflow", () => {
  const file = resolve(__dirname, "../../.github/workflows/release.yml");
  const workflow = parse(readFileSync(file, "utf8")) as { jobs: Record<string, Job> };
  const { android, extension, checksums } = workflow.jobs;
  const publish = workflow.jobs["publish-release"];
  const SIGNING = [
    "ANDROID_KEYSTORE",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
  ];
  const ON_MAIN = "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}";
  const step = (name: string): Step => {
    const found = android.steps.find((s) => s.name === name);
    expect(found, name).toBeDefined();
    return found!;
  };
  const index = (predicate: (s: Step) => boolean): number => android.steps.findIndex(predicate);

  it("runs as the extension job does", () => {
    expect(android.needs).toEqual(extension.needs);
    expect(android.if).toBe(extension.if?.replace("outputs.extension", "outputs.android"));
  });

  it("signs only on a push to main", () => {
    expect(android.env?.SIGN_ANDROID).toBe(ON_MAIN);
  });

  it("reads the signing secrets only in steps of a signing run", () => {
    expect(JSON.stringify(android.env)).not.toMatch(/\bsecrets\b/);
    for (const s of android.steps) {
      if (!/\bsecrets\.ANDROID_/.test(JSON.stringify(s))) continue;
      expect(s.if, s.name).toBe("env.SIGN_ANDROID == 'true'");
    }
    const read = new Set(
      [...JSON.stringify(android).matchAll(/\bsecrets\.(\w+)/g)].map((m) => m[1]),
    );
    expect([...read].sort()).toEqual([...SIGNING, "GITHUB_TOKEN"].sort());
  });

  it("fails a signing run when a secret or the fingerprint is missing", () => {
    const require = step("Require the Android signing secrets");
    for (const name of [...SIGNING, "ANDROID_CERT_SHA256"]) expect(require.run).toContain(name);
    expect(require.env?.ANDROID_CERT_SHA256).toBe("${{ vars.ANDROID_CERT_SHA256 }}");
  });

  it("writes the keystore in the signing step and removes it when the step ends", () => {
    const run = step("Sign the APK").run!;
    expect(run).toContain("umask 077");
    expect(run).toContain(
      `trap 'rm -f "$RUNNER_TEMP/release.jks" "$RUNNER_TEMP/aligned.apk"' EXIT`,
    );
    expect(run.indexOf("trap ")).toBeLessThan(run.indexOf("base64 --decode"));
  });

  // The default waits of the script are what fits into timeout-minutes (#1933).
  it("gives the build step no secret and no other wait", () => {
    const build = android.steps.find((s) => s.run?.includes("tauri android build"))!;
    expect(build.env).toBeUndefined();
    expect(JSON.stringify(workflow)).not.toContain("ANDROID_BUILD_RETRY_WAIT_SECONDS");
  });

  it("builds an arm64 APK named after the release version", () => {
    const build = index((s) => s.run?.includes("tauri android build") ?? false);
    // #1933: through the script that repeats it after a refusal of a Maven repository.
    expect(android.steps[build].run).toBe(
      "node scripts/android/build-with-retry.mts pnpm tauri android build --apk --target aarch64 --ci",
    );
    expect(step("Take the unsigned APK").run).toContain("app-universal-release-unsigned.apk");
    expect(step("Sign the APK").run).toContain(
      '--out "$RUNNER_TEMP/Nixe_${VERSION}_android_arm64.apk"',
    );
    expect(index((s) => s.name === "Set release version")).toBeLessThan(build);
  });

  it("uploads only after apksigner shows the certificate of ANDROID_CERT_SHA256", () => {
    const verify = step("Verify the signing certificate");
    const upload = step("Attach the APK to the release");
    expect(verify.if).toBe("env.SIGN_ANDROID == 'true'");
    expect(upload.if).toBe("env.SIGN_ANDROID == 'true'");
    expect(verify.run).toContain("verify --print-certs");
    expect(verify.run).toContain("Signer #1 certificate SHA-256 digest: $expected");
    expect(index((s) => s === verify)).toBeLessThan(index((s) => s === upload));
    expect(upload.run).toContain("--clobber");
  });

  it("holds back the checksums and the release until the APK is attached", () => {
    expect(checksums.needs).toContain("android");
    expect(publish.needs).toContain("android");
  });
});
