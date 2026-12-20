import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAGE_PATTERN } from "../src/lib/pages";

// The pages the App Store product page links to (#1295): docs/app-store/en-US/*_url.txt.
const site = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(site, path), "utf8");
const privacy = read("privacy.md");
const manifest = read("../src-tauri/gen/apple/nixe_iOS/PrivacyInfo.xcprivacy");
const field = (name: string) => read(`../docs/app-store/en-US/${name}.txt`).trim();

describe("the support and privacy pages", () => {
  it("are the pages the App Store product page names", () => {
    expect(field("support_url")).toBe("https://gravionlabs.github.io/nixe/support");
    expect(field("privacy_policy_url")).toBe("https://gravionlabs.github.io/nixe/privacy");
    expect(read("support.md")).toMatch(/^# Support\n/);
    expect(privacy).toMatch(/^# Privacy\n/);
  });

  it("are pages of the site", () => {
    expect(PAGE_PATTERN).toEqual(expect.arrayContaining(["support.md", "privacy.md"]));
  });

  it("are linked: Support from the navigation, Privacy from Support", () => {
    expect(read("astro.config.mjs")).toContain('{ text: "Support", link: "/support" }');
    expect(read("support.md")).toContain("](./privacy)");
  });

  it("send questions to the GitHub issues", () => {
    expect(read("support.md")).toContain("https://github.com/GravionLabs/nixe/issues");
  });

  // The manifest of the iOS app declares no tracking and no collected data; the page says the same.
  it("agree with the privacy manifest of the iPhone app", () => {
    expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    expect(manifest).toMatch(/<key>NSPrivacyCollectedDataTypes<\/key>\s*<array\/>/);
    expect(privacy).toContain("Nixe collects no data.");
    expect(privacy).toContain("no tracking");
  });

  // Every server the app contacts: the Git host, GitHub for the sign-in, shared pages, images.
  it.each(["Git host", "github.com", "share sheet", "image", "profile repository"])(
    "names %s",
    (text) => {
      expect(privacy).toContain(text);
    },
  );

  it("name the Android app", () => {
    expect(read("support.md")).toContain("](./guide/android)");
    expect(privacy).toContain("The Android app asks GitHub for the newest release only when you choose");
  });

  // The manifest of the Android app declares network access only; the page says the same.
  it("agree with the manifest of the Android app", () => {
    const android = read("../src-tauri/gen/android/app/src/main/AndroidManifest.xml");
    const permissions = [...android.matchAll(/<uses-permission android:name="([^"]+)"/g)];
    expect(permissions.map((match) => match[1])).toEqual(["android.permission.INTERNET"]);
    expect(privacy).toContain("asks for one permission");
  });
});
