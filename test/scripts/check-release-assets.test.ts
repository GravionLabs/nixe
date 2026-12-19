import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkReleaseAssets } from "../../scripts/check-release-assets.mts";

// The asset names of the published release v1.55.1.
const assets = (version: string) => [
  "latest.json",
  `Nixe-${version}-1.x86_64.rpm`,
  `Nixe-${version}-1.x86_64.rpm.sig`,
  `nixe-extension-chromium-${version}.zip`,
  `nixe-extension-firefox-${version}.zip`,
  `Nixe_${version}_aarch64.dmg`,
  `Nixe_${version}_amd64.AppImage`,
  `Nixe_${version}_amd64.AppImage.sig`,
  `Nixe_${version}_amd64.deb`,
  `Nixe_${version}_amd64.deb.sig`,
  `Nixe_${version}_android_arm64.apk`,
  `Nixe_${version}_x64-setup.exe`,
  `Nixe_${version}_x64-setup.exe.sig`,
  `Nixe_${version}_x64.dmg`,
  `Nixe_${version}_x64_en-US.msi`,
  `Nixe_${version}_x64_en-US.msi.sig`,
  "Nixe_aarch64.app.tar.gz",
  "Nixe_aarch64.app.tar.gz.sig",
  "Nixe_x64.app.tar.gz",
  "Nixe_x64.app.tar.gz.sig",
  "sbom.spdx.json",
  "SHA256SUMS",
];

const url = (version: string, file: string) =>
  `https://github.com/GravionLabs/nixe/releases/download/v${version}/${file}`;

const latestJson = (version: string, windows = `Nixe_${version}_x64_en-US.msi`) => ({
  version,
  platforms: {
    "darwin-aarch64": { signature: "s", url: url(version, "Nixe_aarch64.app.tar.gz") },
    "darwin-x86_64": { signature: "s", url: url(version, "Nixe_x64.app.tar.gz") },
    "linux-x86_64": { signature: "s", url: url(version, `Nixe_${version}_amd64.AppImage`) },
    "windows-x86_64": { signature: "s", url: url(version, windows) },
  },
});

const without = (list: string[], name: string) => list.filter((asset) => asset !== name);

describe("checkReleaseAssets", () => {
  it("passes a complete stable release", () => {
    expect(checkReleaseAssets("1.55.1", latestJson("1.55.1"), assets("1.55.1"))).toEqual([]);
  });

  it("passes a pre-release without an msi", () => {
    const version = "1.56.0-rc021";
    const list = assets(version).filter((name) => !name.includes(".msi"));
    const manifest = latestJson(version, `Nixe_${version}_x64-setup.exe`);
    expect(checkReleaseAssets(version, manifest, list)).toEqual([]);
  });

  it("requires the msi of a stable release", () => {
    const list = assets("1.55.1").filter((name) => !name.includes(".msi"));
    const manifest = latestJson("1.55.1", "Nixe_1.55.1_x64-setup.exe");
    expect(checkReleaseAssets("1.55.1", manifest, list)).toEqual(["missing asset: Windows msi"]);
  });

  it.each([
    ["Nixe_1.55.1_aarch64.dmg", "missing asset: macOS dmg (aarch64)"],
    ["Nixe_1.55.1_x64.dmg", "missing asset: macOS dmg (x64)"],
    ["Nixe_1.55.1_amd64.deb", "missing asset: Linux deb"],
    ["Nixe-1.55.1-1.x86_64.rpm", "missing asset: Linux rpm"],
    ["Nixe_1.55.1_android_arm64.apk", "missing asset: Android apk"],
    ["nixe-extension-chromium-1.55.1.zip", "missing asset: Chromium extension"],
    ["nixe-extension-firefox-1.55.1.zip", "missing asset: Firefox extension"],
    ["sbom.spdx.json", "missing asset: SBOM"],
    ["SHA256SUMS", "missing asset: SHA256SUMS"],
    ["latest.json", "missing asset: latest.json"],
    ["Nixe_x64.app.tar.gz.sig", "missing signature: Nixe_x64.app.tar.gz.sig"],
    ["Nixe_1.55.1_x64-setup.exe.sig", "missing signature: Nixe_1.55.1_x64-setup.exe.sig"],
  ])("fails when %s is missing", (name, problem) => {
    expect(
      checkReleaseAssets("1.55.1", latestJson("1.55.1"), without(assets("1.55.1"), name)),
    ).toEqual([problem]);
  });

  it("fails when an installer of latest.json is not attached", () => {
    expect(
      checkReleaseAssets(
        "1.55.1",
        latestJson("1.55.1"),
        without(assets("1.55.1"), "Nixe_aarch64.app.tar.gz"),
      ),
    ).toEqual([
      "missing asset: macOS update (aarch64)",
      "latest.json: darwin-aarch64 points at Nixe_aarch64.app.tar.gz, not attached",
    ]);
  });

  it.each(["darwin-aarch64", "darwin-x86_64", "linux-x86_64", "windows-x86_64"])(
    "fails when latest.json has no %s (another matrix job overwrote it)",
    (platform) => {
      const manifest = latestJson("1.55.1");
      delete (manifest.platforms as Record<string, unknown>)[platform];
      expect(checkReleaseAssets("1.55.1", manifest, assets("1.55.1"))).toEqual([
        `latest.json has no platform ${platform}`,
      ]);
    },
  );

  it("fails when an entry of latest.json has no signature or names another version", () => {
    const manifest = { ...latestJson("1.55.1"), version: "1.55.0" };
    manifest.platforms["linux-x86_64"].signature = "";
    expect(checkReleaseAssets("1.55.1", manifest, assets("1.55.1"))).toEqual([
      "latest.json names version 1.55.0, not 1.55.1",
      "latest.json: linux-x86_64 has no signature",
    ]);
  });

  it("fails on a missing or empty latest.json", () => {
    expect(checkReleaseAssets("1.55.1", undefined, assets("1.55.1"))).toContain(
      "latest.json has no platform darwin-aarch64",
    );
    expect(checkReleaseAssets("1.55.1", {}, assets("1.55.1"))).toHaveLength(5);
  });
});

describe("check-release-assets.mts", () => {
  const script = resolve(import.meta.dirname, "../../scripts/check-release-assets.mts");
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const run = (list: string[], manifest: unknown) => {
    dir = mkdtempSync(join(tmpdir(), "nixe-release-assets-"));
    writeFileSync(join(dir, "assets.txt"), `${list.join("\n")}\n`);
    writeFileSync(join(dir, "latest.json"), JSON.stringify(manifest));
    return spawnSync(
      process.execPath,
      [script, "1.55.1", join(dir, "latest.json"), join(dir, "assets.txt")],
      { encoding: "utf8" },
    );
  };

  it("exits 0 on a complete release", () => {
    const result = run(assets("1.55.1"), latestJson("1.55.1"));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("exits 1 and annotates every problem", () => {
    const result = run(without(assets("1.55.1"), "SHA256SUMS"), latestJson("1.55.1"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("::error::missing asset: SHA256SUMS");
  });
});
