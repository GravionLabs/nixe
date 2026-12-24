// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import type { HxSettingsPage } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it } from "vitest";

import { helixGroups, localizedAppearancePage } from "./helix-texts";

/** Every text a page shows. */
const texts = (page: HxSettingsPage) => [
  page.title,
  ...page
    .sections()
    .flatMap((section) => [
      section.title,
      ...section.items.flatMap((item) => [
        item.label,
        ...(item.kind === "segmented" ? item.options.map((o) => o.label) : []),
        ...(item.kind === "text" ? [item.placeholder] : []),
      ]),
    ]),
];

/** Without a translation the replacements say what helix says; German is in the `.de.spec.ts` files. */
describe("the replaced texts of Helix in English", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    TestBed.configureTestingModule({
      providers: [provideHxTheme({ storageKey: null }), provideHxSettings()],
    });
  });

  it("keeps the titles and order of helix's groups", () => {
    const own = TestBed.inject(HxSettingsRegistry)
      .groups()
      .map(({ id, title, order }) => ({ id, title, order }));
    expect(helixGroups()).toEqual(own);
  });

  it("keeps every text of helix's Appearance page", () => {
    const page = TestBed.inject(HxSettingsRegistry).resolve("appearance")!;
    expect(texts(page)).toContain("UI font size");
    expect(texts(localizedAppearancePage(page))).toEqual(texts(page));
  });
});
