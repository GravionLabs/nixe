// @vitest-environment jsdom
import "@angular/compiler";
import { Input, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { ShortcutSettingComponent } from "./shortcut-setting.component";

// The specs compile with JIT, which does not register signal inputs: declare the one of the
// component, as the compiler of the app does.
Input({ isSignal: true, required: true } as Input)(ShortcutSettingComponent.prototype, "item");

type Pending = { id: string; binding: string; conflicts: string[] } | null;

const command = { id: "save", title: "Save note" };

function render(
  opts: {
    recordingId?: string | null;
    pending?: Pending;
    binding?: string;
    isDefault?: boolean;
    known?: boolean;
  } = {},
) {
  const recordingId = signal(opts.recordingId ?? null);
  const pending = signal<Pending>(opts.pending ?? null);
  const shortcuts = {
    recordingId,
    recording: () => recordingId() !== null,
    pending,
    display: () => opts.binding ?? "Ctrl+S",
    formatBinding: (binding: string) => binding,
    isDefault: () => opts.isDefault ?? true,
    startRecording: vi.fn((id: string) => recordingId.set(id)),
    capture: vi.fn(),
    cancel: vi.fn(),
    savePending: vi.fn(),
    assign: vi.fn(),
    reset: vi.fn(),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ShortcutService, useValue: shortcuts },
      {
        provide: CommandRegistry,
        useValue: { get: () => (opts.known === false ? undefined : command) },
      },
    ],
  });
  TestBed.overrideComponent(ShortcutSettingComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(ShortcutSettingComponent);
  fixture.componentRef.setInput("item", { id: "key", label: "Save note", commandId: "save" });
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, shortcuts };
}

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("ShortcutSettingComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  it("names a shortcut after its setting and starts the recording", () => {
    const { el, fixture, shortcuts } = render();
    const chip = el.querySelector<HTMLButtonElement>("#setting-key")!;
    expect(chip.getAttribute("aria-label")).toBe("Save note: Ctrl+S");
    chip.click();
    expect(shortcuts.startRecording).toHaveBeenCalledWith("save");
    fixture.detectChanges();
    expect(el.querySelector("button.recording")).toBeTruthy();
  });

  it("swallows every key while recording, so no command runs", () => {
    const { el, shortcuts } = render({ recordingId: "save" });
    const outside = vi.fn();
    el.addEventListener("keydown", outside);
    const key = new KeyboardEvent("keydown", { key: "s", bubbles: true, cancelable: true });
    el.querySelector("button.recording")!.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(outside).not.toHaveBeenCalled();
    expect(shortcuts.capture).toHaveBeenCalledWith(key);
  });

  it("cancels the recording when the button loses the focus", () => {
    const { el, shortcuts } = render({ recordingId: "save" });
    el.querySelector("button.recording")!.dispatchEvent(new FocusEvent("blur"));
    expect(shortcuts.cancel).toHaveBeenCalled();
  });

  it("cancels a running recording on destroy", () => {
    const { fixture, shortcuts } = render({ recordingId: "save" });
    fixture.destroy();
    expect(shortcuts.cancel).toHaveBeenCalled();
  });

  it("drops its unsaved shortcut on destroy", () => {
    const { fixture, shortcuts } = render({
      pending: { id: "save", binding: "Ctrl+K", conflicts: [] },
    });
    fixture.destroy();
    expect(shortcuts.cancel).toHaveBeenCalled();
  });

  it("leaves the recording of another row running on destroy", () => {
    const { fixture, shortcuts } = render({ recordingId: "open" });
    fixture.destroy();
    expect(shortcuts.cancel).not.toHaveBeenCalled();
  });

  it("saves or cancels a recorded shortcut and warns about conflicts", () => {
    const { el, shortcuts } = render({
      pending: { id: "save", binding: "Ctrl+K", conflicts: ["Search"] },
    });
    expect(el.querySelector("#setting-key")!.textContent!.trim()).toBe("Ctrl+K");
    expect(el.querySelector("[role=alert]")!.textContent).toContain("Also used by Search");
    button(el, "Save")!.click();
    expect(shortcuts.savePending).toHaveBeenCalled();
    button(el, "Cancel")!.click();
    expect(shortcuts.cancel).toHaveBeenCalled();
  });

  it("removes and resets a changed shortcut", () => {
    const { el, shortcuts } = render({ isDefault: false });
    button(el, "Remove")!.click();
    expect(shortcuts.assign).toHaveBeenCalledWith(command, "");
    button(el, "Reset")!.click();
    expect(shortcuts.reset).toHaveBeenCalledWith(command);
  });

  it("offers neither remove nor reset without a binding at its default", () => {
    const { el } = render({ binding: "" });
    expect(el.querySelector("#setting-key")!.textContent!.trim()).toBe("Not set");
    expect(button(el, "Remove")).toBeUndefined();
    expect(button(el, "Reset")).toBeUndefined();
  });

  it("shows nothing for an unknown command", () => {
    expect(render({ known: false }).el.querySelector("button")).toBeNull();
  });
});
