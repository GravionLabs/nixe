// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TemplateRef } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { describe, expect, it } from "vitest";

import { parseTranslations } from "../i18n/language";
import { builtinSettings } from "./builtin-sections";
import type { SettingsService } from "./settings.service";
import type { SettingRowTemplates } from "./setting-rows";

/** The sections with the real German translation file; no item reads a setting while built. */
describe("builtin sections in German", () => {
  it("shows the example of the folders left out of the health report (#1997)", () => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    loadTranslations(parseTranslations(JSON.parse(readFileSync(file, "utf8")))!);
    try {
      const built = builtinSettings(
        {
          settings: {} as SettingsService,
          obsidian: () => null,
          commands: () => [],
          version: () => "",
        },
        () => ({}) as Record<string, TemplateRef<unknown>> as unknown as SettingRowTemplates,
      );
      const item = built.pages
        .find((p) => p.id === "files")!
        .sections()
        .flatMap((s) => s.items)
        .find((i) => i.id === "health-exclude");
      expect(item).toMatchObject({ placeholder: "Vorlagen, Archiv" });
    } finally {
      clearTranslations();
    }
  });
});
