// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

import type { BaseCell } from "../../core/file/backend";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { viewRows } from "./base-rows";
import { BaseValueComponent } from "./base-value.component";
import { overrideBaseComponents } from "./base.testing";

/** The view cell of an image cell as the core sends it. */
function imageCell(text: string, type: "path" | "url" | null) {
  const cell: BaseCell = {
    type: "image",
    value: { text, image: type && { type, value: text } },
  };
  const [row] = viewRows(
    {
      view: null,
      columns: [{ id: "formula.x", label: "x" }],
      rows: [{ path: "Row.md", note: true, cover: null, cells: [cell] }],
      grouping: null,
      cards: null,
      unsupported: [],
    },
    new Map(),
    true,
  );
  return row!.cells[0]!;
}

function render(text: string, type: "path" | "url" | null) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } }],
  });
  overrideBaseComponents();
  const fixture = TestBed.createComponent(BaseValueComponent);
  fixture.componentRef.setInput("cell", imageCell(text, type));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, img: () => el.querySelector("img") };
}

describe("BaseValueComponent image", () => {
  it.each([
    ["art/a b.png", "path", "asset://localhost/%2Fvault%2Fart%2Fa%20b.png", "a b.png"],
    [
      "https://example.com/p/My%20cat.png?w=1/2",
      "url",
      "https://example.com/p/My%20cat.png?w=1/2",
      "My cat.png",
    ],
  ] as const)("shows the image of %s, named by its file", (text, type, src, alt) => {
    const { img, el } = render(text, type);
    expect(img()!.getAttribute("src")).toBe(src);
    expect(img()!.getAttribute("alt")).toBe(alt);
    expect(img()!.getAttribute("loading")).toBe("lazy");
    expect(el.textContent!.trim()).toBe("");
  });

  it("shows the source of an image that names nothing", () => {
    const { img, el } = render("data:image/png;base64,AA==", null);
    expect(img()).toBeNull();
    expect(el.textContent!.trim()).toBe("data:image/png;base64,AA==");
  });

  it("shows the text of an image that cannot be loaded, and tries again with a new result", () => {
    const { fixture, img, el } = render("gone.png", "path");
    img()!.dispatchEvent(new Event("error"));
    fixture.detectChanges();
    expect(img()).toBeNull();
    expect(el.textContent!.trim()).toBe("gone.png");

    fixture.componentRef.setInput("cell", imageCell("gone.png", "path"));
    fixture.detectChanges();
    expect(img()).not.toBeNull();
  });
});
