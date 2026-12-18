import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { vi } from "vitest";

import type { Command } from "../../core/commands/command-registry";
import { CommandRegistry } from "../../core/commands/command-registry";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import type { script } from "../../core/scripts/scripts.testing";
import { ShellService } from "../../core/shell/shell.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { DEFAULT_TOOLBAR_COMMANDS, TOOLBAR_SEPARATOR } from "../../core/settings/toolbar-core";
import { SettingsService } from "../../core/settings/settings.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ToolbarComponent } from "./toolbar.component";
import { TOOLBAR_MENU } from "./toolbar-commands";

/** Options of {@link renderToolbar}. */
export interface ToolbarRenderOptions {
  path: string | null;
  editing: boolean;
  blocked?: boolean;
  vault?: boolean;
  mode?: "live" | "source" | "reading";
  terminal?: boolean;
  pinned?: ReturnType<typeof script>[];
  unavailable?: string[];
}

/**
 * Renders the toolbar with stub services and the template the spec read from disk (the app build has no `node:fs`); the
 * spec mocks the Tauri modules.
 */
export function renderToolbar(template: string, opts: ToolbarRenderOptions) {
  const start = vi.fn();
  const back = vi.fn();
  const forward = vi.fn();
  const show = vi.fn();
  const reveal = vi.fn().mockResolvedValue(undefined);
  const rename = vi.fn().mockResolvedValue("/v/new.md");
  const editing = signal(opts.editing);
  const blocked = signal(opts.blocked ?? false);
  const mode = signal<"live" | "source" | "reading">(opts.mode ?? "live");
  const propertiesDisplay = signal<"visible" | "folded" | "hidden">("folded");
  const terminalAvailable = signal(opts.terminal ?? false);
  const terminalOpen = signal(false);
  const toolbarCommands = signal([...DEFAULT_TOOLBAR_COMMANDS]);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ScriptsService, useValue: { pinned: signal(opts.pinned ?? []), start } },
      {
        provide: TerminalService,
        useValue: { available: terminalAvailable, open: terminalOpen },
      },
      {
        provide: ShortcutService,
        useValue: {
          keys: (id: string) => KEYS[id] ?? [],
          display: (id: string) => (KEYS[id] ?? []).join("+"),
          aria: (id: string) => (id === "toggle-terminal" ? "Control+`" : null),
        },
      },
      { provide: EditorService, useValue: { editing, blocked, mode } },
      {
        provide: DocumentService,
        useValue: {
          path: signal(opts.path),
          canGoBack: signal(false),
          canGoForward: signal(true),
          back,
          forward,
        },
      },
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal(opts.vault === false ? null : "/v"), reveal },
      },
      { provide: ShellService, useValue: { show } },
      { provide: VaultOpsService, useValue: { rename } },
      {
        provide: SettingsService,
        useValue: {
          propertiesDisplay,
          toolbarCommands,
        },
      },
    ],
  });
  TestBed.overrideComponent(ToolbarComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template,
    },
  });
  const registry = TestBed.inject(CommandRegistry);
  const execute = vi.spyOn(registry, "execute").mockReturnValue(true);
  const unavailable = signal(opts.unavailable ?? []);
  const bookmarked = signal(false);
  const active: Record<string, () => boolean> = {
    "bookmark-note": bookmarked,
    "toggle-terminal": terminalOpen,
  };
  for (const id of [
    ...DEFAULT_TOOLBAR_COMMANDS.filter((id) => id !== TOOLBAR_SEPARATOR),
    ...TOOLBAR_MENU.flat(),
  ]) {
    const command: Command = {
      id,
      group: "File",
      title: TITLES[id] ?? id,
      icon: "M4 4h16",
      active: active[id],
      when: () => !unavailable().includes(id),
      run: () => undefined,
    };
    registry.register(command);
  }
  const fixture = TestBed.createComponent(ToolbarComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const modeButton = (label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>(".modes button")].find(
      (b) => b.getAttribute("aria-label") === label,
    )!;
  return {
    fixture,
    modeButton,
    execute,
    editing,
    blocked,
    mode,
    propertiesDisplay,
    el,
    back,
    forward,
    show,
    reveal,
    rename,
    terminalAvailable,
    terminalOpen,
    start,
    unavailable,
    bookmarked,
    toolbarCommands,
  };
}

const TITLES: Record<string, string> = {
  "new-note": "New note",
  "daily-note": "Open today's daily note",
  "bookmark-note": "Bookmark the note (or remove it)",
  "toggle-terminal": "Toggle terminal",
};

const KEYS: Record<string, string[]> = {
  "new-note": ["Ctrl", "N"],
  "new-folder": ["Ctrl", "Shift", "N"],
  "toggle-editor": ["Ctrl", "E"],
};
