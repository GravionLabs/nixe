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
    expect(android.if).toBe(extension.if);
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

  it("writes the keystore after pnpm install and removes it in every run", () => {
    const install = index((s) => s.run === "pnpm install --frozen-lockfile");
    const write = index((s) => s.name === "Write the keystore and export the signing variables");
    const build = index((s) => s.run?.startsWith("pnpm tauri android build") ?? false);
    expect(install).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(install);
    expect(build).toBeGreaterThan(write);
    expect(android.steps[write].run).toContain("umask 077");
    expect(android.steps[write].run).toContain('"$RUNNER_TEMP/release.jks"');
    const remove = step("Remove the keystore");
    expect(remove.if).toBe("always()");
    expect(remove.run).toContain('rm -f "$RUNNER_TEMP/release.jks"');
    expect(index((s) => s === remove)).toBe(android.steps.length - 1);
  });

  it("builds an arm64 APK named after the release version", () => {
    expect(android.steps[index((s) => s.run?.startsWith("pnpm tauri") ?? false)].run).toBe(
      "pnpm tauri android build --apk --target aarch64 --ci",
    );
    expect(step("Rename the APK").run).toContain(
      '"$RUNNER_TEMP/Nixe_${VERSION}_android_arm64.apk"',
    );
    expect(index((s) => s.name === "Set release version")).toBeLessThan(
      index((s) => s.run?.startsWith("pnpm tauri") ?? false),
    );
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
