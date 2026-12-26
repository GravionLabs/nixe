// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HX_UPDATE_BACKEND, provideHxAppInfo } from "@gravionlabs/helix-app";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ChangesService } from "../../core/git/changes.service";
import { GitService } from "../../core/git/git.service";
import { ReviewService } from "../../core/git/review.service";
import { BacklinksService } from "../../core/index/backlinks.service";
import { IndexService } from "../../core/index/index.service";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { StatusBarComponent } from "./status-bar.component";

function render(unwatched: string | null) {
  const execute = vi.fn();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: IndexService, useValue: { status: signal({ unwatched }) } },
      { provide: CommandRegistry, useValue: { execute } },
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
      { provide: ShortcutService, useValue: { keys: () => [], aria: () => null } },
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
      { provide: TerminalService, useValue: { offered: signal(false), open: signal(false) } },
      provideHxAppInfo({ version: "1.2.0" }),
      { provide: HX_UPDATE_BACKEND, useValue: { check: vi.fn(async () => null) } },
    ],
  });
  const fixture = TestBed.createComponent(StatusBarComponent);
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, execute };
}

describe("StatusBarComponent: a vault that is not watched (#1972)", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows nothing while the vault is watched", () => {
    expect(render(null).el.querySelector(".unwatched")).toBeNull();
  });

  it("says that the vault is not watched and reads it again on a click", () => {
    const { el, execute } = render("limit reached");
    const button = el.querySelector<HTMLButtonElement>(".unwatched button")!;

    expect(button.textContent?.trim()).toBe("Vault not watched");
    button.click();

    expect(execute).toHaveBeenCalledWith("reload");
  });
});
