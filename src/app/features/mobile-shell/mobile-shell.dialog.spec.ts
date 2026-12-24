// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { CUSTOM_ELEMENTS_SCHEMA, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSettingsRegistry } from "@gravionlabs/helix-app";
import { HxMobileShell } from "@gravionlabs/helix-app/workbench";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: vi.fn(), getVersion: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: vi.fn(), relaunch: vi.fn() }));

import { onBackButtonPress } from "@tauri-apps/api/app";
import { exit } from "@tauri-apps/plugin-process";

import { DocumentService } from "../../core/file/document.service";
import { CloneService } from "../../core/git/clone.service";
import { GitService } from "../../core/git/git.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { SettingsService } from "../../core/settings/settings.service";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { CloneComponent } from "../clone/clone.component";
import { MobileShellComponent } from "./mobile-shell.component";

/** The template of a component of `features`, without its styles. */
function template(name: string, component: string) {
  return {
    templateUrl: undefined,
    styleUrl: undefined,
    template: readFileSync(`src/app/features/${name}/${component}.component.html`, "utf8"),
  };
}

/** The shell on Android on the start page, with the Clone dialog open beside it. */
async function openClone() {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 15)");
  vi.mocked(onBackButtonPress).mockReset();
  vi.mocked(onBackButtonPress).mockResolvedValue({ unregister: vi.fn() } as never);
  vi.mocked(exit).mockReset();
  const visible = signal(true);
  const cloning = signal(false);
  const close = vi.fn(async () => visible.set(false));
  const clone = {
    visible,
    cloning,
    close,
    url: signal(""),
    parent: signal(""),
    picksFolder: false,
    percent: signal(null),
    error: signal(""),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path: signal(null), canGoBack: signal(false) } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal(null) } },
      {
        provide: TabsService,
        useValue: { showWorkspace: signal(false), panes: () => [] },
      },
      { provide: SettingsPageService, useValue: { page: signal("") } },
      { provide: HxSettingsRegistry, useValue: {} },
      { provide: TerminalService, useValue: { available: signal(false) } },
      { provide: AppActionsService, useValue: {} },
      { provide: CloneService, useValue: clone },
      { provide: GitService, useValue: { tokenPrompt: signal(null) } },
      { provide: SettingsService, useValue: { gitEnterpriseHost: signal("") } },
    ],
  });
  TestBed.overrideComponent(MobileShellComponent, {
    set: {
      imports: [HxButton, HxMobileShell, HxTooltip],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      ...template("mobile-shell", "mobile-shell"),
    },
  });
  TestBed.overrideComponent(CloneComponent, { set: template("clone", "clone") });
  TestBed.createComponent(MobileShellComponent).detectChanges();
  const dialog = TestBed.createComponent(CloneComponent);
  dialog.detectChanges();
  await dialog.whenStable();
  const press = () => vi.mocked(onBackButtonPress).mock.calls[0][0]({ canGoBack: false });
  return { press, dialog, cloning, close, drawer: TestBed.inject(MobileDrawerService) };
}

describe("MobileShellComponent with a dialog open", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  // Destroys the dialog, also after a failed expectation: it would stay in the body.
  afterEach(() => TestBed.resetTestingModule());

  it("closes the Clone dialog on back before anything else (#1623)", async () => {
    const { press, close, drawer } = await openClone();
    drawer.open();
    press();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(drawer.visible()).toBe(true);
    expect(exit).not.toHaveBeenCalled();
  });

  it("keeps the dialog of a running clone open on back, and the app running (#1623)", async () => {
    const { press, dialog, cloning, close } = await openClone();
    cloning.set(true);
    dialog.detectChanges();
    press();
    await dialog.whenStable();
    expect(close).not.toHaveBeenCalled();
    expect(document.querySelector(".hx-dialog-panel")).not.toBeNull();
    expect(exit).not.toHaveBeenCalled();
  });
});
