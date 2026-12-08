// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB } from "../../core/tabs/tabs.service";
import { VaultProfileEditService } from "../../core/workspace/vault-profile-edit.service";
import { EditConflictComponent } from "./edit-conflict.component";
import { ProfileEditorComponent } from "./profile-editor.component";

describe("ProfileEditorComponent", () => {
  const draft = {
    id: "mine",
    text: signal<string | null>('{\n  "id": "mine"\n}\n'),
    revision: signal(0),
    exists: signal(true),
    dirty: signal(true),
    saving: signal(false),
    conflict: signal<string | null>(null),
    failure: signal<string | null>(null),
    open: vi.fn().mockResolvedValue(undefined),
    edit: vi.fn(),
    save: vi.fn().mockResolvedValue(true),
    reload: vi.fn(),
    keepMine: vi.fn(),
    checkDisk: vi.fn(),
    diagnose: vi.fn().mockResolvedValue([]),
  };
  const edits = { draft: vi.fn(() => draft) };

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
  beforeEach(() => {
    // jsdom has no layout: CodeMirror measures text through ranges.
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: VaultProfileEditService, useValue: edits },
        { provide: CURRENT_TAB, useValue: { profile: signal("mine") } },
        { provide: SettingsService, useValue: { dark: signal(false), zoom: signal(1) } },
      ],
    });
  });

  async function render(): Promise<HTMLElement> {
    for (const [component, name] of [
      [ProfileEditorComponent, "profile-editor"],
      [EditConflictComponent, "edit-conflict"],
    ] as const) {
      TestBed.overrideComponent(component, {
        set: {
          templateUrl: undefined,
          styleUrl: undefined,
          styles: [],
          template: readFileSync(`src/app/features/config-editor/${name}.component.html`, "utf8"),
        },
      });
    }
    const fixture = TestBed.createComponent(ProfileEditorComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const click = (el: HTMLElement, name: string): void =>
    [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)?.click();

  it("shows the manifest of the profile of its tab and saves it", async () => {
    const el = await render();
    expect(edits.draft).toHaveBeenCalledWith("mine");
    expect(draft.open).toHaveBeenCalled();
    expect(el.textContent).toContain("profiles/mine/profile.json");
    expect(el.querySelector(".cm-content")?.textContent).toContain('"mine"');
    click(el, "Save");
    expect(draft.save).toHaveBeenCalled();
  });

  it("offers Reload and Keep mine for a conflict and looks at the file on focus", async () => {
    draft.conflict.set("{}");
    const el = await render();
    click(el, "Reload");
    click(el, "Keep mine");
    expect(draft.reload).toHaveBeenCalled();
    expect(draft.keepMine).toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    expect(draft.checkDisk).toHaveBeenCalled();
    draft.conflict.set(null);
  });
});
