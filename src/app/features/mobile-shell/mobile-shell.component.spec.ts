// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { CUSTOM_ELEMENTS_SCHEMA, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxButton, HxToolbar, HxTooltip } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { DocumentService } from "../../core/file/document.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { MobileShellComponent } from "./mobile-shell.component";

const dir = "src/app/features/mobile-shell";
const css = readFileSync(`${dir}/mobile-shell.component.css`, "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/** The shell with its views as empty elements: the test is about the frame, not the views. */
function render(
  path: string | null = "/vault/Projects/Nixe.md",
  vaultRoot: string | null = "/vault",
) {
  const docPath = signal<string | null>(path);
  const view = signal<string | null>(null);
  const closeTab = vi.fn(() => {
    view.set(null);
    return true;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path: docPath } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal(vaultRoot) } },
      {
        provide: TabsService,
        useValue: { showWorkspace: signal(true), activeTab: () => ({ view }), closeTab },
      },
      { provide: TerminalService, useValue: { available: signal(false) } },
      { provide: AppActionsService, useValue: { showError: vi.fn(), showToast: vi.fn() } },
    ],
  });
  TestBed.overrideComponent(MobileShellComponent, {
    set: {
      imports: [HxButton, HxToolbar, HxTooltip],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/mobile-shell.component.html`, "utf8"),
    },
  });
  const fixture = TestBed.createComponent(MobileShellComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, docPath, view, closeTab, drawer: TestBed.inject(MobileDrawerService) };
}

describe("MobileShellComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows the menu button and the note title in the top bar", () => {
    const { el, fixture, docPath } = render();
    const bar = el.querySelector("header.top-bar hx-toolbar")!;
    expect(bar.querySelector("button.menu-button")!.getAttribute("aria-label")).toBe("Menu");
    expect(bar.querySelector(".title")!.textContent!.trim()).toBe("Nixe.md");
    docPath.set(null);
    fixture.detectChanges();
    expect(bar.querySelector(".title")!.textContent!.trim()).toBe("");
  });

  it("opens and closes the drawer with the menu button", () => {
    const { el, fixture, drawer } = render();
    const button = el.querySelector<HTMLElement>("button.menu-button")!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    button.click();
    fixture.detectChanges();
    expect(drawer.visible()).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.click();
    fixture.detectChanges();
    expect(drawer.visible()).toBe(false);
  });

  it("takes a photo to the inbox from the camera button of the top bar (#1407)", () => {
    const { el, fixture } = render();
    const run = vi.fn();
    TestBed.inject(CommandRegistry).register({
      id: "photo-to-inbox",
      group: "File",
      title: "Photo to inbox",
      run,
    });
    const camera = el.querySelector<HTMLElement>("header.top-bar button.photo")!;
    expect(camera.getAttribute("aria-label")).toBe("Photo to inbox");
    camera.click();
    fixture.detectChanges();
    expect(run).toHaveBeenCalledOnce();
  });

  it("offers no camera outside a vault", () => {
    const { el } = render(null, null);
    expect(el.querySelector("button.photo")).toBeNull();
  });

  it("shows the settings as a full-screen page with back (#1407)", () => {
    const { el, fixture, view, closeTab } = render();
    view.set("settings");
    fixture.detectChanges();
    expect(el.querySelector("button.menu-button")).toBeNull();
    expect(el.querySelector("button.photo")).toBeNull();
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Settings");
    expect(el.querySelector("app-note-bar")).toBeNull();
    expect(el.querySelector("app-sync-indicator")).toBeNull();
    expect(el.querySelector("main")!.classList).not.toContain("note-bar-room");
    const back = el.querySelector<HTMLElement>("button.settings-back")!;
    expect(back.getAttribute("aria-label")).toBe("Back");
    back.click();
    fixture.detectChanges();
    expect(closeTab).toHaveBeenCalledOnce();
    expect(el.querySelector("button.menu-button")).not.toBeNull();
    expect(el.querySelector(".title")!.textContent!.trim()).toBe("Nixe.md");
    expect(el.querySelector("app-note-bar")).not.toBeNull();
  });

  it("renders the note, the note bar, the drawer and the note sheet", () => {
    const { el } = render();
    expect(el.querySelector(".content main app-workspace")).not.toBeNull();
    expect(el.querySelector(".content main app-note-bar")).not.toBeNull();
    expect(el.querySelector("app-mobile-drawer")).not.toBeNull();
    expect(el.querySelector("app-note-sheet")).not.toBeNull();
    expect(el.querySelector("header.top-bar app-sync-indicator")).not.toBeNull();
    expect(el.querySelector("app-sync-sheet")).not.toBeNull();
  });

  it("keeps the room of the note bar free under views that do not pad their own end", () => {
    const { el, fixture, view, docPath } = render();
    const main = el.querySelector("main")!;
    expect(main.classList).not.toContain("note-bar-room");
    view.set("pdf");
    fixture.detectChanges();
    expect(main.classList).toContain("note-bar-room");
    view.set(null);
    docPath.set(null);
    fixture.detectChanges();
    expect(main.classList).toContain("note-bar-room");
    expect(rule("main.note-bar-room")).toContain("padding-bottom: var(--nixe-note-bar-space, 0px)");
  });

  it("has no status bar, activity bar, sidebar, right panel or rail", () => {
    const { el } = render();
    for (const tag of [
      "hx-app-shell",
      "app-status-bar",
      "hx-activity-bar",
      "app-toolbar",
      "app-sidebar",
      ".panel",
    ])
      expect(el.querySelector(tag), tag).toBeNull();
  });

  it("keeps the top bar clear of the top, left and right safe areas", () => {
    const top = rule(".top-bar");
    expect(top).toContain("padding-top: env(safe-area-inset-top, 0px)");
    expect(top).toContain("padding-left: env(safe-area-inset-left, 0px)");
    expect(top).toContain("padding-right: env(safe-area-inset-right, 0px)");
  });

  it("keeps the note clear of the left and right safe areas (landscape)", () => {
    const content = rule(".content");
    expect(content).toContain("padding-left: env(safe-area-inset-left, 0px)");
    expect(content).toContain("padding-right: env(safe-area-inset-right, 0px)");
  });
});
