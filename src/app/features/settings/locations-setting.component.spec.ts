// @vitest-environment jsdom
import "@angular/compiler";
import { Input } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { LocationsSetting } from "../../core/settings/setting-rows";
import { LocationsSettingComponent } from "./locations-setting.component";

// The specs compile with JIT, which does not register signal inputs: declare the one of the
// component, as the compiler of the app does.
Input({ isSignal: true, required: true } as Input)(LocationsSettingComponent.prototype, "item");

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

/** Lets the promises of a click settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

describe("LocationsSettingComponent (#495)", () => {
  function renderLocations(variables: { name: string; path: string }[]) {
    const save = vi.fn().mockResolvedValue(undefined);
    const remove = vi.fn().mockResolvedValue(undefined);
    const item: LocationsSetting = {
      id: "location-variables",
      variables: () => variables,
      save,
      remove,
      reserved: ["Home"],
    };
    TestBed.resetTestingModule();
    TestBed.overrideComponent(LocationsSettingComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(LocationsSettingComponent);
    fixture.componentRef.setInput("item", item);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const fill = (label: string, text: string) => {
      const input = el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.value = text;
      input.dispatchEvent(new Event("input"));
      // The app checks for changes after each key; the fixture does not.
      fixture.detectChanges();
    };
    return { fixture, el, save, remove, fill };
  }

  it("lists the variables with their folders", () => {
    const { el } = renderLocations([{ name: "Books", path: "D:\\Cloud\\Bücher" }]);
    expect(el.querySelector(".loc-name")!.textContent).toBe("$Books");
    expect(el.querySelector(".loc-path")!.textContent).toBe("D:\\Cloud\\Bücher");
    expect(renderLocations([]).el.textContent).toContain("No variable defined");
  });

  it("adds a variable and clears the form", async () => {
    const { el, fixture, save, fill } = renderLocations([]);
    fill("Variable name", "Books");
    fill("Folder", "/data/books");
    button(el, "Add")!.click();
    await settle();
    expect(save).toHaveBeenCalledWith("Books", "/data/books", null);
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Folder"]')!.value).toBe("");
  });

  it("edits a row under its previous name and cancels an edit", async () => {
    const { el, fixture, save, fill } = renderLocations([{ name: "Books", path: "/b" }]);
    button(el, "Edit")!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Variable name"]')!.value).toBe(
      "Books",
    );
    fill("Variable name", "Library");
    button(el, "Save")!.click();
    await settle();
    expect(save).toHaveBeenCalledWith("Library", "/b", "Books");
    button(el, "Edit")!.click();
    fixture.detectChanges();
    button(el, "Cancel")!.click();
    fixture.detectChanges();
    expect(button(el, "Add")).toBeTruthy();
  });

  it("removes a variable", () => {
    const { el, remove } = renderLocations([{ name: "Books", path: "/b" }]);
    button(el, "Remove")!.click();
    expect(remove).toHaveBeenCalledWith("Books");
  });

  it("shows why a variable is refused and keeps the form", async () => {
    const { el, fixture, save, fill } = renderLocations([]);
    save.mockRejectedValue("$Home is a built-in variable and cannot be redefined");
    fill("Variable name", "Home");
    fill("Folder", "/h");
    button(el, "Add")!.click();
    await settle();
    fixture.detectChanges();
    expect(el.querySelector("[role=alert]")!.textContent).toContain("built-in");
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Folder"]')!.value).toBe("/h");
  });

  it("shows why a removal failed and clears the error after a successful one", async () => {
    const { el, fixture, remove } = renderLocations([{ name: "Books", path: "/b" }]);
    remove.mockRejectedValueOnce("file is read-only");
    button(el, "Remove")!.click();
    await settle();
    fixture.detectChanges();
    expect(el.querySelector("[role=alert]")!.textContent).toContain("read-only");
    button(el, "Remove")!.click();
    await settle();
    fixture.detectChanges();
    expect(el.querySelector("[role=alert]")).toBeNull();
  });

  it("saves with Enter in the folder field and drops the edit of a removed row", async () => {
    const { el, fixture, save, fill } = renderLocations([{ name: "Books", path: "/b" }]);
    fill("Folder", "/data");
    el.querySelector('input[aria-label="Folder"]')!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" }),
    );
    await settle();
    expect(save).toHaveBeenCalledWith("", "/data", null);
    fixture.detectChanges();
    button(el, "Edit")!.click();
    fixture.detectChanges();
    button(el, "Remove")!.click();
    await settle();
    fixture.detectChanges();
    expect(button(el, "Add")).toBeTruthy();
  });
});
