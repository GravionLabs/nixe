// @vitest-environment jsdom
import "@angular/compiler";
import { Input } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { UnmappedSettingComponent } from "./unmapped-setting.component";

// The specs compile with JIT, which does not register signal inputs: declare the one of the
// component, as the compiler of the app does.
Input({ isSignal: true, required: true } as Input)(UnmappedSettingComponent.prototype, "item");

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

const NAMES = ["a.one", "a.two", "a.three", "a.four", "a.five", "a.six"];

function render(names: readonly string[]) {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  TestBed.resetTestingModule();
  TestBed.overrideComponent(UnmappedSettingComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(UnmappedSettingComponent);
  const show = async (next: readonly string[]) => {
    fixture.componentRef.setInput("item", { id: "unmapped-plugin-demo", names: next });
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const el = fixture.nativeElement as HTMLElement;
  const listed = () => [...el.querySelectorAll("li")].map((li) => li.textContent!.trim());
  const text = () => el.textContent!.replace(/\s+/g, " ");
  const status = () => el.querySelector("[role=status]")!.textContent!.trim();
  const copy = async () => {
    el.querySelector<HTMLButtonElement>("button")!.click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { show, ready: show(names), el, listed, text, status, copy, writeText };
}

describe("UnmappedSettingComponent (#1985)", () => {
  it("says the number and lists a few names directly", async () => {
    const one = render(["app.plugins"]);
    await one.ready;
    expect(one.text()).toContain("It used 1 part of Obsidian’s plugin API");
    expect(one.listed()).toEqual(["app.plugins"]);
    expect(one.el.querySelector("details")).toBeNull();
    const five = render(NAMES.slice(0, 5));
    await five.ready;
    expect(five.text()).toContain("It used 5 parts of");
    expect(five.el.querySelector("details")).toBeNull();
  });

  it("folds many names into a details element", async () => {
    const many = render(NAMES);
    await many.ready;
    expect(many.text()).toContain("It used 6 parts of");
    expect(many.el.querySelector("details summary")!.textContent).toContain("Show the names");
    expect(many.el.querySelectorAll("details li")).toHaveLength(6);
  });

  it("copies the names, one per line, and says so until a new one appears", async () => {
    const note = render(["a.one", "a.two"]);
    await note.ready;
    expect(note.status()).toBe("");
    await note.copy();
    expect(note.writeText).toHaveBeenCalledExactlyOnceWith("a.one\na.two");
    expect(note.status()).toBe("Copied");
    await note.show(["a.one", "a.three", "a.two"]);
    expect(note.listed()).toEqual(["a.one", "a.three", "a.two"]);
    expect(note.status()).toBe("");
  });

  it("says when the clipboard refuses", async () => {
    const note = render(["a.one"]);
    await note.ready;
    note.writeText.mockRejectedValueOnce(new Error("denied"));
    await note.copy();
    expect(note.status()).toBe("The names could not be copied.");
    await note.copy();
    expect(note.status()).toBe("Copied");
  });
});
