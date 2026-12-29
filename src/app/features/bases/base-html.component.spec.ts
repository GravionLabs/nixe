// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

import { MarkdownService } from "../../core/markdown/markdown.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseHtmlComponent } from "./base-html.component";
import { overrideBaseComponents } from "./base.testing";

const FILES = ["notes/Row.md", "notes/My note.md", "other/Far.md", "pics/a.png", "book.pdf"];

/** The HTML `source` of a formula in the row of `notes/Row.md`. */
function render(source: string, providers: unknown[] = []) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal("/vault"), vaultFiles: signal(FILES) },
      },
      ...(providers as []),
    ],
  });
  overrideBaseComponents();
  const fixture = TestBed.createComponent(BaseHtmlComponent);
  fixture.componentRef.setInput("value", { source, path: "notes/Row.md" });
  const opened: string[] = [];
  const urls: string[] = [];
  fixture.componentInstance.opened.subscribe((path) => opened.push(path));
  fixture.componentInstance.openedUrl.subscribe((url) => urls.push(url));
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, opened, urls };
}

/** A click with `button`; tells whether the webview would follow it and whether others hear it. */
function press(el: HTMLElement, target: Element, button = 0) {
  const type = button === 0 ? "click" : "auxclick";
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button });
  const heard = vi.fn();
  const outer = document.createElement("div");
  outer.addEventListener(type, heard);
  outer.append(el);
  target.dispatchEvent(event);
  return { followed: !event.defaultPrevented, heard: heard.mock.calls.length > 0 };
}

describe("BaseHtmlComponent", () => {
  it("shows the HTML", () => {
    const { el } = render("<b>bold</b> &amp; more");
    expect(el.querySelector("b")!.textContent).toBe("bold");
    expect(el.textContent).toContain("bold & more");
  });

  it.each([
    ["script", "<script>alert(1)</script>"],
    ["[onerror]", '<img src="x" onerror="alert(1)">'],
    ["style", "x<style>body { display: none }</style>"],
    ["form, button, input", '<form><button>x</button><input type="text"></form>'],
    ["[href]", '<a href="javascript:alert(1)">x</a>'],
    ["[data-target]", '<a class="wikilink" data-target="Secret">x</a>'],
    ["[style*=position]", '<div style="position: fixed; inset: 0">x</div>'],
  ])("puts no %s into the page", (selector, source) => {
    expect(render(source).el.querySelector(selector)).toBeNull();
  });

  it("shows nothing when nothing is left", () => {
    expect(render("<script>alert(1)</script>").el.textContent!.trim()).toBe("");
  });

  it("shows the source as text when the sanitizer fails", () => {
    const markdown = {
      sanitizeHtml: () => {
        throw new Error("broken");
      },
    };
    const { el } = render("<b>bold</b>", [{ provide: MarkdownService, useValue: markdown }]);
    expect(el.querySelector("b")).toBeNull();
    expect(el.textContent!.trim()).toBe("<b>bold</b>");
  });

  it("follows a new value", () => {
    const { fixture, el } = render("<b>old</b>");
    fixture.componentRef.setInput("value", { source: "<i>new</i>", path: "notes/Row.md" });
    fixture.detectChanges();
    expect(el.querySelector("b")).toBeNull();
    expect(el.querySelector("i")!.textContent).toBe("new");
  });

  it.each([
    ["own.png", "asset://localhost/%2Fvault%2Fnotes%2Fown.png"],
    ["../pics/a.png", "asset://localhost/%2Fvault%2Fpics%2Fa.png"],
    ["a.png", "asset://localhost/%2Fvault%2Fpics%2Fa.png"],
    ["/pics/a.png", "asset://localhost/%2Fvault%2Fpics%2Fa.png"],
    ["https://example.com/a.png", "https://example.com/a.png"],
  ])("loads the image %s as the note of the row does", (src, wanted) => {
    const { el } = render(`<img src="${src}">`);
    expect(el.querySelector("img")!.getAttribute("src")).toBe(wanted);
  });

  it.each(["\\\\host\\share\\a.png", "//host/share/a.png", "%5C%5Chost%5Cshare%5Ca.png"])(
    "loads no file of a server: %s",
    (src) => {
      expect(render(`<img src="${src}">`).el.innerHTML).not.toContain("asset:");
    },
  );

  const link = (href: string) => `<a href="${href}"><b>x</b></a>`;

  // Enter on a link is a click of the browser.
  it.each([
    ["the left", 0],
    ["the middle", 1],
  ])("opens links with %s button and never in the page", (_name, button) => {
    for (const [source, wanted] of [
      [link("https://example.com/a"), { urls: ["https://example.com/a"] }],
      [link("mailto:a@example.com"), { urls: ["mailto:a@example.com"] }],
      [link("tel:+41123"), { urls: ["tel:+41123"] }],
      [link("My%20note.md"), { opened: ["notes/My note.md"] }],
      [link("My note"), { opened: ["notes/My note.md"] }],
      [link("Far#Heading"), { opened: ["other/Far.md"] }],
      [link("/book.pdf"), { opened: ["book.pdf"] }],
      [link("Gone.md"), {}],
      [link("../../outside.md"), {}],
      [link("//host/share/Far.md"), {}],
      [link("file:///vault/other/Far.md"), {}],
      [link("#heading"), {}],
      [link("javascript:alert(1)"), {}],
      ["<a><b>x</b></a>", {}],
      ['<svg><a xlink:href="Far"><b>x</b></a></svg>', { opened: ["other/Far.md"] }],
    ] as [string, { opened?: string[]; urls?: string[] }][]) {
      const { el, opened, urls } = render(source);
      const pressed = press(el, el.querySelector("b, a")!, button);
      expect(pressed, source).toEqual({ followed: false, heard: false });
      expect({ opened, urls }, source).toEqual({ opened: [], urls: [], ...wanted });
    }
  });

  it("opens nothing with the right button and leaves clicks beside a link alone", () => {
    const { el, opened, urls } = render(`${link("https://example.com")}<i>text</i>`);
    press(el, el.querySelector("a")!, 2);
    expect({ opened, urls }).toEqual({ opened: [], urls: [] });
    expect(press(el, el.querySelector("i")!)).toEqual({ followed: true, heard: true });
  });

  it.each([
    ["i", 0, 1],
    ["i", 1, 0],
    ["i", 2, 0],
    ["a b", 0, 0],
    ["summary b", 0, 0],
    ["details p", 0, 1],
  ])("tells of a click on %s with button %i: %i times", (selector, button, times) => {
    const { fixture, el } = render(
      `${link("https://example.com")}<i>text</i><details><summary><b>more</b></summary><p>x</p></details>`,
    );
    const beside = vi.fn();
    fixture.componentInstance.beside.subscribe(beside);
    press(el, el.querySelector(selector)!, button);
    expect(beside).toHaveBeenCalledTimes(times);
  });
});
