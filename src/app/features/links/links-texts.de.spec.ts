// @vitest-environment jsdom
import { clearTranslations, loadTranslations } from "@angular/localize";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseTranslations } from "../../core/i18n/language";
import { setUiLocale } from "../../core/i18n/ui-locale";
import * as actionTexts from "../../core/links/link-action-texts";
import { archiveBadges } from "./link-card";
import { colorName } from "../../core/links/collection-colors";
import { collectionName } from "./collection-actions.service";
import type { LinkItem } from "../../core/links/link-list";
import { linksTexts } from "./links-texts";

/** The texts of the Links view with the real German translation file (docs/frontend/i18n.md). */
describe("texts of the Links view in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    setUiLocale("de");
  });

  afterAll(() => {
    clearTranslations();
    setUiLocale("en-US");
  });

  it("names the colors of a collection", () => {
    expect(colorName("red")).toBe("Rot");
    expect(colorName("violet")).toBe("Violett");
  });

  it("counts links in the singular and the plural", () => {
    expect(actionTexts.count(1)).toBe("1 Link");
    expect(actionTexts.count(3)).toBe("3 Links");
    expect(actionTexts.moved(2, "Lesen")).toBe("2 Links nach „Lesen“ verschoben");
  });

  it("translates the hidden links of the status filter", () => {
    expect(linksTexts.hidden(1, "read")).toBe("1 gelesener Link ausgeblendet");
    expect(linksTexts.hidden(4, "unread")).toBe("4 ungelesene Links ausgeblendet");
    expect(linksTexts.noUnread(0)).toBe("Keine ungelesenen Links.");
  });

  it("translates the error of a refused name", () => {
    expect(() => collectionName("  ")).toThrow("Eine Sammlung braucht einen Namen.");
  });

  it("translates the badges of the archive formats", () => {
    const link = { archive: [], path: "Links/a.md", title: "A" } as unknown as LinkItem;
    expect(archiveBadges(link, true).map((badge) => badge.label)).toEqual(["Lesetext"]);
  });
});
