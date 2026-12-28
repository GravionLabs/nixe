// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { signal } from "@angular/core";
import type { Type } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./json-editor", () => ({
  createJsonEditor: vi.fn(() => ({ destroy: vi.fn(), dispatch: vi.fn() })),
  jsonTheme: () => [],
}));

import { parseTranslations } from "../../core/i18n/language";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB } from "../../core/tabs/tabs.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import { vaultConfigSchema } from "../../core/workspace/vault-config-schema";
import { VaultProfileEditService } from "../../core/workspace/vault-profile-edit.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConfigEditorComponent } from "./config-editor.component";
import { createJsonEditor } from "./json-editor";
import { ProfileEditorComponent } from "./profile-editor.component";

const file = {
  id: "mine",
  text: signal("{}"),
  revision: signal(0),
  open: vi.fn().mockResolvedValue(undefined),
};

/** The JSON editors and the schema behind them, with the real German translation file (#1997). */
describe("JSON editors in German", () => {
  beforeAll(() => {
    const path = resolve(__dirname, "../../../locale/messages.de.json");
    loadTranslations(parseTranslations(JSON.parse(readFileSync(path, "utf8")))!);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: VaultConfigEditService, useValue: file },
        { provide: VaultProfileEditService, useValue: { draft: () => file } },
        { provide: FolderRolesService, useValue: { roles: signal([]) } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal(null) } },
        { provide: CURRENT_TAB, useValue: { profile: signal("mine") } },
        { provide: SettingsService, useValue: { dark: signal(false), zoom: signal(1) } },
      ],
    });
  });

  async function ariaLabel(component: Type<unknown>): Promise<string> {
    TestBed.overrideComponent(component, {
      set: {
        imports: [],
        templateUrl: undefined,
        styleUrl: undefined,
        styleUrls: [],
        styles: [],
        template: '<div class="host"></div>',
      },
    });
    const fixture = TestBed.createComponent(component);
    await fixture.whenStable();
    return vi.mocked(createJsonEditor).mock.calls[0]![0].ariaLabel;
  }

  it("names the editor of the vault configuration", async () => {
    expect(await ariaLabel(ConfigEditorComponent)).toBe("JSON von .nixe/config.json");
  });

  it("names the editor of a vault profile", async () => {
    expect(await ariaLabel(ProfileEditorComponent)).toBe("JSON von profile.json");
  });

  it("says in German which role names the schema takes", () => {
    const parsed = vaultConfigSchema.safeParse({ folders: { "a b": {} } });
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
      "Ein Rollenname hat nur Buchstaben, Ziffern, - und _.",
    );
  });
});
