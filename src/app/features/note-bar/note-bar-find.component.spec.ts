// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { ViewChild } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { NoteBarComponent } from "./note-bar.component";
import { renderNoteBar } from "./note-bar.testing";

// JIT without the Angular compiler plugin does not see signal queries; register them as the plugin would.
for (const name of ["zoomPopover", "moreMenu"])
  ViewChild(name, { isSignal: true } as ViewChild)(NoteBarComponent.prototype, name);

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

const template = readFileSync("src/app/features/note-bar/note-bar.component.html", "utf8");
const render = (options: Parameters<typeof renderNoteBar>[1]) => renderNoteBar(template, options);

describe("find in the more menu of the note bar", () => {
  it.each([
    { editing: true, id: "find", refocused: false },
    { editing: false, id: "find", refocused: true },
    { editing: true, id: "bookmark-note", refocused: true },
  ])(
    "gives the focus back to its button after $id, editing $editing: $refocused (#1870)",
    ({ editing, id, refocused }) => {
      const r = render({ editing });
      r.click(".more");
      const focus = vi.spyOn(r.q(".more"), "focus");
      r.menuItem(id).click();
      r.settle();
      expect(r.ran).toEqual([id]);
      expect(focus).toHaveBeenCalledTimes(refocused ? 1 : 0);
      expect(document.querySelector('[role="menuitem"]')).toBeNull();
    },
  );
});
