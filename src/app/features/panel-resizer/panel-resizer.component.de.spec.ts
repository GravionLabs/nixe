// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseTranslations } from "../../core/i18n/language";
import { PanelResizerComponent } from "./panel-resizer.component";

/** The default label, with the real German translation file (#1997). */
describe("PanelResizerComponent in German", () => {
  beforeAll(() => {
    const path = resolve(__dirname, "../../../locale/messages.de.json");
    loadTranslations(parseTranslations(JSON.parse(readFileSync(path, "utf8")))!);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  it("names a resizer without a label of its own", () => {
    const fixture = TestBed.createComponent(PanelResizerComponent);
    expect(fixture.componentInstance.label).toBe("Größe des Bereichs ändern");
  });
});
