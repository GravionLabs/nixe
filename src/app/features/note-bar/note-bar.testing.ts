import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { vi } from "vitest";
import { CommandRegistry } from "../../core/commands/command-registry";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { ViewMode } from "../../core/settings/settings-core";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { KeyboardService } from "../../core/shell/keyboard.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { NoteBarComponent } from "./note-bar.component";

/** The harness of the specs of the note bar. */
const IDS = [
  "view-reading",
  "view-live",
  "view-source",
  "zoom-in",
  "zoom-out",
  "zoom-reset",
  "command-palette",
  "forward",
  "bookmark-note",
  "find",
  "export-html",
  "export-pdf",
];

interface Options {
  view?: "pdf" | "epub" | null;
  path?: string | null;
  canGoBack?: boolean;
  canGoForward?: boolean;
  editing?: boolean;
  blocked?: boolean;
  /** The number of open tabs of each pane. */
  tabs?: readonly number[];
}

export function renderNoteBar(template: string, options: Options = {}) {
  const ran: string[] = [];
  const path = signal<string | null>(options.path === undefined ? "/vault/Nixe.md" : options.path);
  const mode = signal<ViewMode>("live");
  const view = signal(options.view ?? null);
  const zoom = signal(150);
  const scale = signal(80.4);
  const back = vi.fn();
  const rename = vi.fn().mockResolvedValue("");
  const showError = vi.fn();
  const keyboardOpen = signal(false);
  const panes = signal(
    (options.tabs ?? [1]).map((count) => ({ tabs: Array.from({ length: count }) })),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path,
          canGoBack: signal(options.canGoBack ?? true),
          canGoForward: signal(options.canGoForward ?? false),
          back,
        },
      },
      {
        provide: EditorService,
        useValue: {
          mode,
          editing: signal(options.editing ?? false),
          blocked: signal(options.blocked ?? false),
        },
      },
      { provide: SettingsService, useValue: { zoom } },
      {
        provide: TabsService,
        useValue: {
          activeTab: () => ({ view }),
          panes,
          activePdf: () => (view() === "pdf" ? { scale } : null),
        },
      },
      { provide: VaultOpsService, useValue: { rename } },
      { provide: AppActionsService, useValue: { showError } },
      { provide: KeyboardService, useValue: { open: keyboardOpen, inset: signal(0) } },
    ],
  });
  TestBed.overrideComponent(NoteBarComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template,
    },
  });
  const registry = TestBed.inject(CommandRegistry);
  for (const id of IDS)
    registry.register({ id, group: "View", title: id, run: () => void ran.push(id) });
  const fixture = TestBed.createComponent(NoteBarComponent);
  const settle = () => fixture.detectChanges();
  settle();
  const el = fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLButtonElement>(s: string) => document.querySelector<T>(s)!;
  const click = (s: string) => {
    q(s).click();
    settle();
  };
  const modes = () => [...el.querySelectorAll<HTMLButtonElement>(".modes button")];
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent!.trim() === label,
    )!;
  return {
    fixture,
    el,
    q,
    click,
    settle,
    modes,
    menuItem,
    ran,
    path,
    mode,
    view,
    zoom,
    back,
    rename,
    showError,
    keyboardOpen,
    panes,
  };
}

/**
 * A scroll container next to the bar, as the editor and the reading view are, scrolled by `to`. `to` takes any
 * scrollTop, also one below 0 or past the end, as the iOS rubber band reports it.
 */
export function scroller(r: ReturnType<typeof renderNoteBar>, tag = "div", scrollHeight = 2000) {
  const box = document.createElement(tag);
  const inner = document.createElement("div");
  box.append(inner);
  r.el.parentElement!.append(box);
  let scrollTop = 0;
  Object.defineProperty(inner, "clientHeight", { value: 600 });
  Object.defineProperty(inner, "scrollHeight", { value: scrollHeight });
  Object.defineProperty(inner, "scrollTop", { get: () => scrollTop });
  const to = (top: number) => {
    scrollTop = top;
    inner.dispatchEvent(new Event("scroll"));
    r.settle();
  };
  return { box, inner, to };
}
