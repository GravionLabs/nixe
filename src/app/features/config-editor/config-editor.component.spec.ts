// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import { ConfigEditorComponent } from "./config-editor.component";

describe("ConfigEditorComponent", () => {
  const edit = {
    text: signal<string | null>('{\n  "language": "de"\n}\n'),
    revision: signal(0),
    exists: signal(true),
    dirty: signal(false),
    saving: signal(false),
    conflict: signal<string | null>(null),
    failure: signal<string | null>(null),
    open: vi.fn().mockResolvedValue(undefined),
    edit: vi.fn(),
    save: vi.fn().mockResolvedValue(true),
    reload: vi.fn(),
    keepMine: vi.fn(),
  };
  const roles = signal([{ role: "areas", path: "Bereiche", description: null, missing: true }]);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
  beforeEach(() => {
    window.matchMedia ??= (() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })) as never;
    // jsdom has no layout: CodeMirror measures text through ranges.
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    vi.spyOn(backend, "validateVaultConfig").mockResolvedValue([]);
    edit.conflict.set(null);
    edit.failure.set(null);
    edit.exists.set(true);
    edit.dirty.set(false);
    edit.save.mockClear();
    edit.reload.mockClear();
    edit.keepMine.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: VaultConfigEditService, useValue: edit },
        { provide: SettingsService, useValue: { dark: signal(false), zoom: signal(1) } },
        { provide: FolderRolesService, useValue: { roles } },
      ],
    });
  });

  async function render(): Promise<HTMLElement> {
    TestBed.overrideComponent(ConfigEditorComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        styles: [],
        template: readFileSync(
          "src/app/features/config-editor/config-editor.component.html",
          "utf8",
        ),
      },
    });
    const fixture = TestBed.createComponent(ConfigEditorComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it("shows the file in an editor and opens it through the service", async () => {
    const el = await render();
    expect(edit.open).toHaveBeenCalled();
    expect(el.querySelector(".cm-content")?.textContent).toContain('"language"');
    expect(el.textContent).toContain(".nixe/config.json");
  });

  it("says when the file does not exist yet and reports a role whose folder is missing", async () => {
    edit.exists.set(false);
    const el = await render();
    expect(el.textContent).toContain("first save creates the file");
    expect(el.textContent).toContain("“Bereiche” of the role areas does not exist");
  });

  it("offers Reload and Keep mine for a file that changed on disk", async () => {
    edit.conflict.set("{}");
    const el = await render();
    const buttons = [...el.querySelectorAll("button")];
    buttons.find((b) => b.textContent?.includes("Reload"))?.click();
    buttons.find((b) => b.textContent?.includes("Keep mine"))?.click();
    expect(edit.reload).toHaveBeenCalled();
    expect(edit.keepMine).toHaveBeenCalled();
  });

  it("saves from the button and shows why a save failed", async () => {
    edit.dirty.set(true);
    edit.failure.set("Not saved. Line 2: x");
    const el = await render();
    expect(el.textContent).toContain("Not saved. Line 2: x");
    [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Save"))?.click();
    expect(edit.save).toHaveBeenCalled();
  });
});
