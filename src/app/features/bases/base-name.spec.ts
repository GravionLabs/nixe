// @vitest-environment jsdom
import "@angular/compiler";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { fakeBackend, initBaseTests, render, renamer, table } from "./base.testing";

describe("BaseComponent rename", () => {
  beforeAll(initBaseTests);
  beforeEach(() => {
    renamer.rename.mockReset();
  });

  async function start() {
    fakeBackend(async () => table("Dune"));
    const t = render();
    await t.settle();
    return t;
  }
  const nameInput = (el: HTMLElement) => el.querySelector<HTMLInputElement>("header input");

  it("edits the name on a double click and renames on Enter", async () => {
    renamer.rename.mockResolvedValue("/vault/Reads.base");
    const { el, fixture, settle } = await start();
    expect(nameInput(el)).toBeNull();
    el.querySelector<HTMLElement>("header .name")!.dispatchEvent(new MouseEvent("dblclick"));
    fixture.detectChanges();
    const input = nameInput(el)!;
    expect(input.value).toBe("Library");
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(renamer.rename).toHaveBeenCalledWith("/vault/Library.base", "Reads.base");
    expect(nameInput(el)).toBeNull();
  });

  it("opens a new base with its name selected and renames on Enter (#1014)", async () => {
    renamer.rename.mockResolvedValue("/vault/Reads.base");
    const { el, fixture, baseNaming, settle } = await start();
    baseNaming.set(true);
    fixture.detectChanges();
    await settle();
    const input = nameInput(el)!;
    expect(input.value).toBe("Library");
    expect(baseNaming()).toBe(false);
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(renamer.rename).toHaveBeenCalledWith("/vault/Library.base", "Reads.base");
  });

  it("keeps the new base unnamed on Escape (#1014)", async () => {
    const { el, fixture, baseNaming, settle } = await start();
    baseNaming.set(true);
    fixture.detectChanges();
    await settle();
    nameInput(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });

  it("starts on F2 and cancels on Escape without renaming", async () => {
    const { el, fixture } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "Other";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });

  it("refuses a taken name inline with the reason and renames nothing", async () => {
    renamer.rename.mockImplementation(async () => {
      throw new Error("already exists: /vault/Reads.base");
    });
    const { el, fixture, settle, alert } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "Reads";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(nameInput(el)).not.toBeNull();
    expect(alert()).toContain("already exists");
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(alert()).toBeNull();
  });

  it("refuses an empty name and does not rename an unchanged one", async () => {
    const { el, fixture, settle, alert } = await start();
    fixture.nativeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
    fixture.detectChanges();
    const input = nameInput(el)!;
    input.value = "  ";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(alert()).toContain("empty");
    input.value = "Library";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await settle();
    expect(nameInput(el)).toBeNull();
    expect(renamer.rename).not.toHaveBeenCalled();
  });
});
