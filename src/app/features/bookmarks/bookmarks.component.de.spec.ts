// @vitest-environment jsdom
import "@angular/compiler";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { parseTranslations } from "../../core/i18n/language";
import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { DocumentService } from "../../core/file/document.service";
import { SearchService } from "../../core/index/search.service";
import { ShellService } from "../../core/shell/shell.service";
import { BookmarksComponent } from "./bookmarks.component";

/** The component started with the real German translation file (docs/frontend/i18n.md). */
describe("BookmarksComponent in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  it("shows the German texts of the template", () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: BookmarksService,
          useValue: { items: signal([]), notice: signal(null), relative: () => null },
        },
        { provide: DocumentService, useValue: { path: signal(null) } },
        { provide: SearchService, useValue: {} },
        { provide: ShellService, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(BookmarksComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector("header span")?.textContent).toBe("Lesezeichen");
    expect(el.querySelector("button.add")?.getAttribute("aria-label")).toBe("Neue Gruppe");
    expect(el.querySelector(".status")?.textContent?.trim()).toContain("Noch keine Lesezeichen");
    expect(el.textContent).not.toContain("No bookmarks yet");
  });
});
