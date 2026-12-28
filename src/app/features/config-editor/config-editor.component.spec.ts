// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { ApplicationRef, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { FolderRolesService } from "../../core/workspace/folder-roles.service";
import { VaultConfigEditService } from "../../core/workspace/vault-config-edit.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ConfigEditorComponent } from "./config-editor.component";
import { ConfigFieldsComponent } from "./config-fields.component";
import { ConfigRolesComponent } from "./config-roles.component";
import { EditConflictComponent } from "./edit-conflict.component";

describe("ConfigEditorComponent", () => {
  const edit = {
    text: signal<string | null>('{\n  "language": "de"\n}\n'),
    revision: signal(0),
    exists: signal(true),
    dirty: signal(false),
    saving: signal(false),
    reading: signal(false),
    conflict: signal<string | null>(null),
    failure: signal<string | null>(null),
    open: vi.fn().mockResolvedValue(undefined),
    edit: vi.fn((text: string) => edit.text.set(text)),
    save: vi.fn().mockResolvedValue(true),
    reload: vi.fn(),
    keepMine: vi.fn(),
  };
  const roles = signal([{ role: "areas", path: "Bereiche", description: null, missing: true }]);

  const messages = { add: vi.fn() };

  const START = '{\n  "language": "de"\n}\n';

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
    vi.spyOn(backend, "listFolders").mockResolvedValue(["Areas", "Bereiche"]);
    vi.spyOn(backend, "listVaultFiles").mockResolvedValue([
      ".nixe/config.json",
      "Home.md",
      "Templates/Day.md",
    ]);
    edit.text.set(START);
    edit.conflict.set(null);
    edit.failure.set(null);
    edit.reading.set(false);
    messages.add.mockClear();
    edit.exists.set(true);
    edit.dirty.set(false);
    edit.save.mockClear();
    edit.reload.mockClear();
    edit.keepMine.mockClear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: VaultConfigEditService, useValue: edit },
        { provide: HxMessageService, useValue: messages },
        { provide: SettingsService, useValue: { dark: signal(false), zoom: signal(1) } },
        { provide: FolderRolesService, useValue: { roles } },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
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
    TestBed.overrideComponent(EditConflictComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        styles: [],
        template: readFileSync(
          "src/app/features/config-editor/edit-conflict.component.html",
          "utf8",
        ),
      },
    });
    TestBed.overrideComponent(ConfigFieldsComponent, {
      set: {
        templateUrl: undefined,
        styleUrls: [],
        styles: [],
        template: readFileSync(
          "src/app/features/config-editor/config-fields.component.html",
          "utf8",
        ),
      },
    });
    TestBed.overrideComponent(ConfigRolesComponent, {
      set: {
        templateUrl: undefined,
        styleUrls: [],
        styles: [],
        template: readFileSync(
          "src/app/features/config-editor/config-roles.component.html",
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

  const input = (el: HTMLElement, label: string): HTMLInputElement =>
    el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;

  async function type(field: HTMLInputElement, value: string): Promise<void> {
    field.value = value;
    field.dispatchEvent(new Event("input"));
    await TestBed.inject(ApplicationRef).whenStable();
  }

  const button = (el: HTMLElement, name: string): HTMLButtonElement =>
    [...el.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
    )!;

  async function click(el: HTMLElement, name: string): Promise<void> {
    button(el, name).click();
    await TestBed.inject(ApplicationRef).whenStable();
  }

  it("opens on the form and switches to the JSON and back to the same draft", async () => {
    const el = await render();
    expect(el.querySelector<HTMLElement>(".host")?.hidden).toBe(true);
    expect(el.querySelector('[role="table"]')).not.toBeNull();
    await type(input(el, "Folder of areas"), "Bereiche");
    await click(el, "JSON");
    expect(el.querySelector<HTMLElement>(".host")?.hidden).toBe(false);
    expect(el.querySelector('[role="table"]')).toBeNull();
    expect(el.querySelector(".cm-content")?.textContent).toContain('"areas": "Bereiche"');
    await click(el, "Form");
    expect(input(el, "Folder of areas").value).toBe("Bereiche");
  });

  it("adds an own role, says that it needs a description and removes it", async () => {
    const el = await render();
    const name = el.querySelector<HTMLInputElement>(".add input")!;
    await type(name, "recipes");
    await click(el, "Add role");
    const row = el.querySelector('[data-role="recipes"]')!;
    expect(row.textContent).toContain("An own role needs a description.");
    await type(input(el, "Description of recipes"), "What I cook");
    expect(row.textContent).not.toContain("needs a description");
    await click(el, "Remove role recipes");
    expect(el.querySelector('[data-role="recipes"]')).toBeNull();
    expect(edit.text()).not.toContain("recipes");
  });

  it("refuses a role name that is taken", async () => {
    const el = await render();
    await type(el.querySelector<HTMLInputElement>(".add input")!, "areas");
    await click(el, "Add role");
    expect(el.textContent).toContain("This role is in the table already.");
    expect(edit.text()).toBe(START);
  });

  it("shows a fault of the core at the folder of its role", async () => {
    edit.text.set('{"folders": {"areas": "X", "projects": "X"}}');
    vi.mocked(backend.validateVaultConfig).mockResolvedValue([
      { path: "folders.projects", message: "one role per folder" },
    ]);
    const el = await render();
    expect(el.querySelector('[data-role="projects"]')?.textContent).toContain(
      "one role per folder",
    );
    expect(el.querySelector('[data-role="areas"]')?.textContent).not.toContain(
      "one role per folder",
    );
  });

  it("shows a message instead of the table for a draft that is no JSON", async () => {
    edit.text.set('{"folders": {');
    const el = await render();
    expect(el.querySelector('[role="table"]')).toBeNull();
    expect(el.textContent).toContain("no valid JSON");
    await click(el, "Edit as JSON");
    expect(el.querySelector<HTMLElement>(".host")?.hidden).toBe(false);
  });

  it("takes the folder of the file again after a reload", async () => {
    edit.text.set('{"folders": {"areas": "Areas"}}');
    const el = await render();
    await type(input(el, "Folder of areas"), "Typed");
    edit.text.set('{"folders": {"areas": "FromDisk"}}');
    edit.revision.update((n) => n + 1);
    await TestBed.inject(ApplicationRef).whenStable();
    expect(input(el, "Folder of areas").value).toBe("FromDisk");
    expect(edit.text()).toBe('{"folders": {"areas": "FromDisk"}}');
  });

  it("shows a loading state until the file is read", async () => {
    edit.text.set(null);
    const el = await render();
    expect(el.querySelector('[role="status"] hx-skeleton')).not.toBeNull();
    expect(el.querySelector('[role="table"]')).toBeNull();
    expect(el.querySelector(".add")).toBeNull();
  });

  it("shows a failed read once, with a retry, instead of the table", async () => {
    edit.text.set(null);
    edit.failure.set("no access");
    const el = await render();
    expect(el.textContent?.split("no access")).toHaveLength(2);
    expect(el.querySelector('[role="table"]')).toBeNull();
    await click(el, "Retry");
    expect(edit.reload).toHaveBeenCalled();
    edit.reading.set(true);
    await TestBed.inject(ApplicationRef).whenStable();
    expect(button(el, "Retry").getAttribute("aria-busy")).toBe("true");
    await click(el, "Retry");
    expect(edit.reload).toHaveBeenCalledOnce();
  });

  it.each(["recipes", "areas"])("offers Undo for the removed role %s", async (role) => {
    const text = `{"folders": {"${role}": {"path": "R", "description": "d", "color": "red"}}}`;
    edit.text.set(text);
    const el = await render();
    await click(el, `Remove role ${role}`);
    expect(edit.text()).toBe('{"folders": {}}');
    const toast = messages.add.mock.calls[0]![0] as { action: { label: string; run(): void } };
    expect(toast.action.label).toBe("Undo");
    toast.action.run();
    await TestBed.inject(ApplicationRef).whenStable();
    expect(edit.text()).toBe(text);
    expect(input(el, `Folder of ${role}`).value).toBe("R");
  });

  it("drops the empty entry of a standard role when its description is left", async () => {
    edit.text.set('{"folders": {"areas": {"path": "", "description": ""}}}');
    const el = await render();
    input(el, "Description of areas").dispatchEvent(new Event("blur"));
    expect(edit.text()).toBe('{"folders": {}}');
  });

  it("keeps the focus in the form after a role is removed", async () => {
    edit.text.set('{"folders": {"recipes": {"path": "R", "description": "d"}}}');
    const el = await render();
    document.body.appendChild(el);
    await click(el, "Remove role recipes");
    expect(document.activeElement?.closest("app-config-roles")).not.toBeNull();
    el.remove();
  });

  it("saves from the keyboard in the form", async () => {
    const el = await render();
    input(el, "Folder of areas").dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true }),
    );
    expect(edit.save).not.toHaveBeenCalled();
    const event = new KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input(el, "Folder of areas").dispatchEvent(event);
    expect(edit.save).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it("writes language and daily format, and removes the key of an emptied field", async () => {
    edit.text.set('{"language": "de", "daily": {"format": "YYYY", "later": 1}}');
    const el = await render();
    await type(input(el, "Language"), "en");
    await type(input(el, "Format of daily notes"), "DD.MM.YYYY");
    expect(JSON.parse(edit.text()!)).toEqual({
      language: "en",
      daily: { format: "DD.MM.YYYY", later: 1 },
    });
    await type(input(el, "Language"), "");
    await type(input(el, "Format of daily notes"), "");
    expect(JSON.parse(edit.text()!)).toEqual({ daily: { later: 1 } });
  });

  it("writes the weekly and monthly notes, each with its own label and key", async () => {
    edit.text.set('{"weekly": {"later": 1}}');
    const el = await render();
    await type(input(el, "Format of weekly notes"), "GGGG-[W]WW");
    await type(input(el, "Format of monthly notes"), "YYYY-MM");
    expect(JSON.parse(edit.text()!)).toEqual({
      weekly: { later: 1, format: "GGGG-[W]WW" },
      monthly: { format: "YYYY-MM" },
    });
    await type(input(el, "Format of weekly notes"), "");
    expect(JSON.parse(edit.text()!)).toEqual({
      weekly: { later: 1 },
      monthly: { format: "YYYY-MM" },
    });
  });

  it("shows the folder and template of the weekly and monthly notes each in its own field", async () => {
    const disk =
      '{"weekly": {"folder": "Weeks", "template": "Templates/Week.md"}, ' +
      '"monthly": {"folder": "Months", "template": "Templates/Month.md"}}';
    edit.text.set(disk);
    const el = await render();
    expect(input(el, "Folder of weekly notes").value).toBe("Weeks");
    expect(input(el, "Template of weekly notes").value).toBe("Templates/Week.md");
    expect(input(el, "Folder of monthly notes").value).toBe("Months");
    expect(input(el, "Template of monthly notes").value).toBe("Templates/Month.md");
  });

  it("writes the folder and template of the weekly and monthly notes and takes them again after a reload", async () => {
    edit.text.set("{}");
    const el = await render();
    await type(input(el, "Folder of weekly notes"), "Weeks");
    await type(input(el, "Template of weekly notes"), "Templates/Week.md");
    await type(input(el, "Folder of monthly notes"), "Months");
    await type(input(el, "Template of monthly notes"), "Templates/Month.md");
    expect(JSON.parse(edit.text()!)).toEqual({
      weekly: { folder: "Weeks", template: "Templates/Week.md" },
      monthly: { folder: "Months", template: "Templates/Month.md" },
    });
    const disk =
      '{"weekly": {"folder": "WeeksDisk", "template": "W.md"}, ' +
      '"monthly": {"folder": "MonthsDisk", "template": "M.md"}}';
    edit.text.set(disk);
    edit.revision.update((n) => n + 1);
    await TestBed.inject(ApplicationRef).whenStable();
    expect(input(el, "Folder of weekly notes").value).toBe("WeeksDisk");
    expect(input(el, "Template of weekly notes").value).toBe("W.md");
    expect(input(el, "Folder of monthly notes").value).toBe("MonthsDisk");
    expect(input(el, "Template of monthly notes").value).toBe("M.md");
    expect(edit.text()).toBe(disk);
  });

  it("writes a folder of the notes and takes the one of the file after a reload", async () => {
    const el = await render();
    await type(input(el, "Template folder"), "Areas");
    expect(JSON.parse(edit.text()!).templates).toEqual({ folder: "Areas" });
    edit.text.set('{"templates": {"folder": "FromDisk"}}');
    edit.revision.update((n) => n + 1);
    await TestBed.inject(ApplicationRef).whenStable();
    expect(input(el, "Template folder").value).toBe("FromDisk");
    expect(edit.text()).toBe('{"templates": {"folder": "FromDisk"}}');
  });

  it("adds a file role, asks for its file, removes it and offers Undo", async () => {
    const el = await render();
    await type(el.querySelector<HTMLInputElement>(".files .add input")!, "home");
    await click(el, "Add file role");
    const row = el.querySelector('[data-file="home"]')!;
    expect(row.textContent).toContain("A file role needs a file.");
    await type(input(el, "File of home"), "Home.md");
    expect(row.textContent).not.toContain("needs a file");
    const added = edit.text()!;
    await click(el, "Remove file role home");
    expect(el.querySelector('[data-file="home"]')).toBeNull();
    expect(edit.text()).toBe(START);
    const toast = messages.add.mock.calls[0]![0] as { action: { run(): void } };
    toast.action.run();
    expect(edit.text()).toBe(added);
  });

  it("writes the picked files and takes those of the file after a reload", async () => {
    edit.text.set('{"files": {"home": "Old.md"}}');
    const el = await render();
    await type(input(el, "File of home"), "Home.md");
    await type(input(el, "Template of daily notes"), "Templates/Day.md");
    expect(JSON.parse(edit.text()!)).toEqual({
      files: { home: "Home.md" },
      daily: { template: "Templates/Day.md" },
    });
    const disk = '{"files": {"home": "Disk.md"}, "daily": {"template": "T.md"}}';
    edit.text.set(disk);
    edit.revision.update((n) => n + 1);
    await TestBed.inject(ApplicationRef).whenStable();
    expect(input(el, "File of home").value).toBe("Disk.md");
    expect(input(el, "Template of daily notes").value).toBe("T.md");
    expect(edit.text()).toBe(disk);
  });

  it("offers the files of the vault without the hidden ones", async () => {
    edit.text.set('{"files": {"home": "Home.md"}}');
    const el = await render();
    input(el, "File of home")
      .closest("hx-auto-complete")!
      .querySelector<HTMLButtonElement>("button")!
      .click();
    await TestBed.inject(ApplicationRef).whenStable();
    const options = [...document.querySelectorAll('[role="option"]')].map((o) =>
      o.textContent?.trim(),
    );
    expect(options).toEqual(["Home.md", "Templates/Day.md"]);
  });

  it("shows a path outside the vault at its field", async () => {
    edit.text.set('{"daily": {"template": "../x.md"}, "files": {"home": "../h.md"}}');
    vi.mocked(backend.validateVaultConfig).mockResolvedValue([
      { path: "daily.template", message: "template is outside" },
      { path: "files.home", message: "file is outside" },
    ]);
    const el = await render();
    const field = input(el, "Template of daily notes").closest("hx-field")!;
    expect(field.textContent).toContain("template is outside");
    expect(el.querySelector('[data-file="home"]')?.textContent).toContain("file is outside");
  });
});
