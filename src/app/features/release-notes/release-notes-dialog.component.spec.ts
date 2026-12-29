// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MarkdownService } from "../../core/markdown/markdown.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { ReleaseNotesService } from "../../core/updater/release-notes.service";
import type { ReleaseNotesView } from "../../core/updater/release-notes.service";
import { RELEASES_URL, ReleaseNotesDialogComponent } from "./release-notes-dialog.component";
import { OpenerService } from "../../core/dialog/opener.service";
import { OpenerFake } from "../../../testing/dialog-fake";

describe("ReleaseNotesDialogComponent (#1990)", () => {
  const view = signal<ReleaseNotesView | null>(null);
  const close = vi.fn();
  let opener: OpenerFake;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    opener = new OpenerFake();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: OpenerService, useValue: opener },
        { provide: ReleaseNotesService, useValue: { view, close } },
        { provide: MarkdownService, useValue: { render: (text: string) => text } },
        { provide: AppActionsService, useValue: { run: (action: () => unknown) => action() } },
      ],
    });
  });

  function render(shown: ReleaseNotesView) {
    view.set(shown);
    const fixture = TestBed.createComponent(ReleaseNotesDialogComponent);
    fixture.detectChanges();
    const dialog = () => document.querySelector('[role="dialog"]')!;
    return { fixture, dialog };
  }

  it("shows each release in the order given and says that the notes come from GitHub", () => {
    const { fixture, dialog } = render({
      status: "loaded",
      notes: [
        { version: "1.4.0", notes: "<p>four</p>" },
        { version: "1.3.0", notes: "<p>three</p>" },
      ],
    });
    expect([...dialog().querySelectorAll("section h2")].map((h) => h.textContent)).toEqual([
      "1.4.0",
      "1.3.0",
    ]);
    expect(dialog().textContent).toContain("These notes come from GitHub.");
    fixture.destroy();
  });

  it("opens a web link in the system browser and follows no other one", () => {
    const { fixture, dialog } = render({
      status: "loaded",
      notes: [
        { version: "1.4.0", notes: '<a href="https://example.org/a">a</a> <a href="b.md">b</a>' },
      ],
    });
    for (const link of dialog().querySelectorAll<HTMLElement>(".markdown-body a")) {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
    }
    expect(opener.urls).toEqual(["https://example.org/a"]);
    fixture.destroy();
  });

  it.each([
    [{ status: "failed" } as const, "Without a network"],
    [{ status: "loading" } as const, "Loading from GitHub"],
    [{ status: "loaded", notes: [] } as const, "no release notes to show"],
  ])("says what it has for %j and links to the releases page", (shown, text) => {
    const { fixture, dialog } = render(shown as ReleaseNotesView);
    expect(dialog().textContent).toContain(text);
    dialog().querySelector<HTMLElement>("button.all")!.click();
    expect(opener.urls).toEqual([RELEASES_URL]);
    dialog().querySelector<HTMLElement>("button.close")!.click();
    expect(close).toHaveBeenCalled();
    fixture.destroy();
  });
});
