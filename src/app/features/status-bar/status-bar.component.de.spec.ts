// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { signal } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { HX_UPDATE_BACKEND, HxUpdateService, provideHxAppInfo } from "@gravionlabs/helix-app";
import type { HxUpdateBackend } from "@gravionlabs/helix-app";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ChangesService } from "../../core/git/changes.service";
import { GitService } from "../../core/git/git.service";
import { ReviewService } from "../../core/git/review.service";
import { parseTranslations } from "../../core/i18n/language";
import { BacklinksService } from "../../core/index/backlinks.service";
import { IndexService } from "../../core/index/index.service";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { StatusBarComponent } from "./status-bar.component";

const backend = {
  check: vi.fn(),
  install: vi.fn(),
  relaunch: vi.fn(async () => {}),
} satisfies HxUpdateBackend;

const update = { version: "2.0.0", notes: null, date: null };

/** The update item of the status bar with the real German translation file (docs/frontend/i18n.md). */
describe("StatusBarComponent in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  beforeEach(() => {
    backend.check.mockReset();
    backend.install.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: ScriptsService, useValue: { running: signal([]) } },
        {
          provide: ScriptTriggersService,
          useValue: { running: signal([]), failures: signal([]) },
        },
        { provide: GitService, useValue: { status: signal(null) } },
        { provide: ChangesService, useValue: {} },
        { provide: ReviewService, useValue: {} },
        { provide: ShellService, useValue: {} },
        { provide: SettingsService, useValue: { zoom: signal(100) } },
        { provide: TabsService, useValue: { activePdf: signal(null) } },
        {
          provide: ShortcutService,
          useValue: { keys: () => [], display: () => "", aria: () => null },
        },
        { provide: EditorService, useValue: { stats: signal(null), mode: signal("live") } },
        { provide: DocumentService, useValue: { path: signal(null) } },
        {
          provide: BacklinksService,
          useValue: {
            state: signal("idle"),
            backlinks: signal([]),
            key: signal(""),
            refresh: vi.fn(),
          },
        },
        { provide: CommandRegistry, useValue: { execute: vi.fn() } },
        { provide: IndexService, useValue: { status: signal({ unwatched: null }) } },
        { provide: WorkspaceService, useValue: {} },
        { provide: TerminalService, useValue: { offered: signal(false), open: signal(false) } },
        provideHxAppInfo({ version: "1.2.0" }),
        { provide: HX_UPDATE_BACKEND, useValue: backend },
      ],
    });
  });

  function render() {
    const fixture = TestBed.createComponent(StatusBarComponent);
    fixture.detectChanges();
    const item = () =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>("hx-status-update")!;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const label = () => item().querySelector(".hx-update-label")!.textContent!.trim();
    /** Opens the popover of the item and gives the text of its button. */
    const action = async () => {
      item().querySelector("button")!.click();
      await settle();
      return document.querySelector(".hx-update-action")!.textContent!.trim();
    };
    return { service: TestBed.inject(HxUpdateService), settle, label, action, fixture };
  }

  it("names the check, the running check and the up-to-date state", async () => {
    let answer!: (value: null) => void;
    backend.check.mockReturnValue(new Promise((done) => (answer = done)));
    const { service, settle, label } = render();
    expect(label()).toBe("Nach Updates suchen");

    const checking = service.check({ manual: true });
    await Promise.resolve();
    TestBed.tick();
    expect(label()).toBe("Suche nach Updates");

    answer(null);
    await checking;
    await settle();
    expect(label()).toBe("Aktuell");
  });

  it("names a found update, its button and the running installation", async () => {
    backend.check.mockResolvedValue(update);
    backend.install.mockReturnValue(new Promise(() => {}));
    const { service, settle, label, action } = render();
    await service.check({ manual: true });
    await settle();
    expect(label()).toBe("Update 2.0.0");
    expect(await action()).toBe("Installieren und neu starten");

    void service.installAndRestart();
    await Promise.resolve();
    TestBed.tick();
    expect(label()).toBe("Update wird installiert");
  });

  it("names a failed update and the way to try again", async () => {
    backend.check.mockRejectedValue(new Error("offline"));
    const { service, settle, label, action, fixture } = render();
    await service.check({ manual: true });
    await settle();
    expect(label()).toBe("Update fehlgeschlagen");
    expect(await action()).toBe("Erneut versuchen");
    fixture.destroy();
  });
});
