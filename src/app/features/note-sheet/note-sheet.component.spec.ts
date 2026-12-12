// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Component, EventEmitter, Output, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxDrawer, HxSelectButton } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { DocumentService } from "../../core/file/document.service";
import { BacklinksService } from "../../core/index/backlinks.service";
import { OutlineService } from "../../core/outline/outline.service";
import { NoteSheetComponent } from "./note-sheet.component";
import { NoteSheetService } from "./note-sheet.service";

const dir = "src/app/features/note-sheet";

const outlineStubs: StubOutlineComponent[] = [];
@Component({ selector: "app-outline", template: "outline" })
class StubOutlineComponent {
  @Output() jumped = new EventEmitter<void>();
  constructor() {
    outlineStubs.push(this);
  }
}
@Component({ selector: "app-backlinks", template: "backlinks" })
class StubBacklinksComponent {
  @Output() failed = new EventEmitter<string>();
}
@Component({ selector: "app-properties-panel", template: "properties" })
class StubPropertiesComponent {
  @Output() failed = new EventEmitter<string>();
}

function render(content = "one two three", backlinks = 2, state = "ready") {
  const path = signal<string | null>("/vault/a.md");
  const editorText = signal<string | null>(null);
  const refresh = vi.fn().mockResolvedValue(undefined);
  const key = signal("a");
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path, content: signal(content) } },
      { provide: OutlineService, useValue: { editorText } },
      {
        provide: BacklinksService,
        useValue: {
          key,
          refresh,
          state: signal(state),
          backlinks: signal(Array.from({ length: backlinks }, () => ({}))),
        },
      },
    ],
  });
  TestBed.overrideComponent(NoteSheetComponent, {
    set: {
      imports: [
        HxDrawer,
        HxSelectButton,
        StubOutlineComponent,
        StubBacklinksComponent,
        StubPropertiesComponent,
      ],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/note-sheet.component.html`, "utf8"),
    },
  });
  const fixture = TestBed.createComponent(NoteSheetComponent);
  const settle = () => {
    // The drawer opens from an effect once its template is there.
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  };
  settle();
  const sheet = TestBed.inject(NoteSheetService);
  const q = (s: string) => document.querySelector<HTMLElement>(s);
  const open = () => {
    sheet.open();
    settle();
  };
  const views = () =>
    [...document.querySelectorAll("app-outline, app-backlinks, app-properties-panel")].map((e) =>
      e.tagName.toLowerCase(),
    );
  const choose = (label: string) => {
    [...document.querySelectorAll<HTMLButtonElement>(".switch button")]
      .find((b) => b.textContent!.trim() === label)!
      .click();
    settle();
  };
  const text = (s: string) => q(s)?.textContent!.replace(/\s+/g, " ").trim();
  return { fixture, sheet, settle, open, q, views, choose, text, path, editorText, refresh, key };
}

describe("NoteSheetComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("is a drawer from the bottom that is closed at first", () => {
    const r = render();
    expect(r.q(".note-sheet")).toBeNull();
    r.open();
    expect(r.q(".hx-drawer-panel-bottom.note-sheet")).not.toBeNull();
  });

  it("shows one view at a time, chosen by the segmented control", () => {
    const r = render();
    r.open();
    expect(
      [...document.querySelectorAll(".switch button")].map((b) => b.textContent!.trim()),
    ).toEqual(["Outline", "Links", "Properties"]);
    expect(r.views()).toEqual(["app-outline"]);
    r.choose("Links");
    expect(r.views()).toEqual(["app-backlinks"]);
    r.choose("Properties");
    expect(r.views()).toEqual(["app-properties-panel"]);
  });

  it("closes when the outline jumped to a heading", () => {
    const r = render();
    r.open();
    outlineStubs.at(-1)!.jumped.emit();
    r.settle();
    expect(r.sheet.visible()).toBe(false);
  });

  it("closes when another note opens", () => {
    const r = render();
    r.open();
    r.path.set("/vault/b.md");
    r.settle();
    expect(r.sheet.visible()).toBe(false);
  });

  it("closes with the close button and is closed again after it is destroyed", () => {
    const r = render();
    r.open();
    r.q(".hx-dialog-close")!.click();
    r.settle();
    expect(r.sheet.visible()).toBe(false);
    r.open();
    r.fixture.destroy();
    expect(r.sheet.visible()).toBe(false);
  });

  it("shows words, reading time and the backlink count, of the unsaved text too", () => {
    const r = render();
    r.open();
    expect(r.text(".words")).toBe("3 words");
    expect(r.text(".reading-time")).toBe("Reading time: under a minute");
    expect(r.text(".backlink-count")).toBe("2 backlinks");
    r.editorText.set("word ".repeat(401));
    r.settle();
    expect(r.text(".words")).toBe("401 words");
    expect(r.text(".reading-time")).toBe("Reading time: 2 min");
  });

  it("leaves the backlink count out while there is no index", () => {
    const r = render("one", 1, "idle");
    r.open();
    expect(r.text(".words")).toBe("1 word");
    expect(r.q(".backlink-count")).toBeNull();
  });

  it("reads the backlinks only while it is open", () => {
    const r = render();
    expect(r.refresh).not.toHaveBeenCalled();
    r.open();
    expect(r.refresh).toHaveBeenCalledTimes(1);
    r.key.set("b");
    r.settle();
    expect(r.refresh).toHaveBeenCalledTimes(2);
  });
});
