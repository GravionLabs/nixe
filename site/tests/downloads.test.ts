import { describe, expect, it } from "vitest";
import { detectPlatform, LATEST_URL, PLATFORMS, resolveDownloads, type ReleaseAsset } from "../downloads";

const base = "https://github.com/GravionLabs/nixe/releases/download/v1.2.3/";
// The assets of a release: the installers, the APK, the updater signatures and packages, the browser extension.
const names = [
  "latest.json",
  "SHA256SUMS",
  "Nixe-1.2.3-1.x86_64.rpm",
  "Nixe-1.2.3-1.x86_64.rpm.sig",
  "nixe-extension-chromium-1.2.3.zip",
  "Nixe_1.2.3_aarch64.dmg",
  "Nixe_1.2.3_amd64.AppImage",
  "Nixe_1.2.3_amd64.AppImage.sig",
  "Nixe_1.2.3_amd64.deb",
  "Nixe_1.2.3_amd64.deb.sig",
  "Nixe_1.2.3_android_arm64.apk",
  "Nixe_1.2.3_x64-setup.exe",
  "Nixe_1.2.3_x64-setup.exe.sig",
  "Nixe_1.2.3_x64.dmg",
  "Nixe_1.2.3_x64_en-US.msi",
  "Nixe_1.2.3_x64_en-US.msi.sig",
  "Nixe_aarch64.app.tar.gz",
  "Nixe_x64.app.tar.gz",
];
const assets: ReleaseAsset[] = names.map((name) => ({ name, browser_download_url: base + name }));
const platform = (id: string) => PLATFORMS.find((p) => p.id === id)!;

describe("resolveDownloads", () => {
  it("picks the installers of each platform from the asset names, never a signature", () => {
    expect(resolveDownloads(platform("linux"), assets).map((d) => d.url)).toEqual([
      base + "Nixe_1.2.3_amd64.AppImage",
      base + "Nixe_1.2.3_amd64.deb",
      base + "Nixe-1.2.3-1.x86_64.rpm",
    ]);
    expect(resolveDownloads(platform("macos"), assets).map((d) => d.url)).toEqual([
      base + "Nixe_1.2.3_aarch64.dmg",
      base + "Nixe_1.2.3_x64.dmg",
    ]);
    expect(resolveDownloads(platform("windows"), assets).map((d) => d.url)).toEqual([
      base + "Nixe_1.2.3_x64-setup.exe",
      base + "Nixe_1.2.3_x64_en-US.msi",
    ]);
    expect(resolveDownloads(platform("android"), assets)).toEqual([
      { label: ".apk", url: base + "Nixe_1.2.3_android_arm64.apk", direct: true },
    ]);
  });

  it("keeps the .apk on the release page for a release without the arm64 APK", () => {
    const other = [{ name: "Nixe_1.2.3_android_x86_64.apk", browser_download_url: base + "x" }];
    expect(resolveDownloads(platform("android"), other)).toEqual([
      { label: ".apk", url: LATEST_URL, direct: false },
    ]);
  });

  it("falls back to the latest release page without assets (not loaded, API failure)", () => {
    expect(resolveDownloads(platform("windows"), [])).toEqual([
      { label: ".exe", url: LATEST_URL, direct: false },
      { label: ".msi", url: LATEST_URL, direct: false },
    ]);
  });

  it("does not offer the Intel macOS dmg as the Apple Silicon build, nor the other way round", () => {
    const intel = [{ name: "Nixe_1.2.3_x64.dmg", browser_download_url: base + "x" }];
    expect(resolveDownloads(platform("macos"), intel).map((d) => d.direct)).toEqual([false, true]);
    const arm = [{ name: "Nixe_1.2.3_aarch64.dmg", browser_download_url: base + "a" }];
    expect(resolveDownloads(platform("macos"), arm).map((d) => d.direct)).toEqual([true, false]);
  });

  it("keeps the .msi of a pre-release without one on the release page", () => {
    const nsisOnly = assets.filter((a) => !a.name.includes(".msi"));
    expect(resolveDownloads(platform("windows"), nsisOnly).map((d) => d.direct)).toEqual([true, false]);
  });
});

describe("detectPlatform", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "macos"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "linux"],
    ["Mozilla/5.0 (Linux; Android 14)", "android"],
    ["", undefined],
  ])("%s", (ua, id) => {
    expect(detectPlatform(ua)).toBe(id);
  });
});
