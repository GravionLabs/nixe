// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TabsService } from "../tabs/tabs.service";
import { TerminalService } from "../terminal/terminal.service";
import { INSERT_NOTE_REFERENCE, terminalCommands } from "./terminal.commands";

describe("terminal commands (#1362)", () => {
  const path = signal<string | null>(null);
  const view = signal<string | null>(null);
  const supported = { value: true };
  const terminal = {
    get supported() {
      return supported.value;
    },
    canReference: vi.fn((p: string | null) => p !== null && p.startsWith("/v/")),
    insertReference: vi.fn(async (_p: string | null) => true),
  };

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    path.set(null);
    view.set(null);
    supported.value = true;
    terminal.insertReference.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TerminalService, useValue: terminal },
        { provide: TabsService, useValue: { activeTab: () => ({ view, doc: { path } }) } },
      ],
    });
  });

  const command = () => TestBed.runInInjectionContext(() => terminalCommands())[0];

  it("is Mod+Alt+R, also inside the webview", () => {
    expect(command()).toMatchObject({
      id: INSERT_NOTE_REFERENCE,
      shortcut: "Mod+Alt+R",
      keys: ["Mod+Alt+R"],
    });
  });

  it("is disabled without a note and enabled with one, in every view mode", () => {
    const c = command();
    expect(c.when!()).toBe(false);
    path.set("/v/Notes/Daily/2026-12-10.md");
    expect(c.when!()).toBe(true);
    void c.run();
    expect(terminal.insertReference).toHaveBeenCalledWith("/v/Notes/Daily/2026-12-10.md");
  });

  it("is disabled in a tab of another view and for a file outside the vault", () => {
    const c = command();
    path.set("/v/a.md");
    view.set("graph");
    expect(c.when!()).toBe(false);
    view.set(null);
    path.set("/elsewhere/a.md");
    expect(c.when!()).toBe(false);
  });

  it("does not exist where there is no terminal", () => {
    supported.value = false;
    expect(TestBed.runInInjectionContext(() => terminalCommands())).toEqual([]);
  });
});
