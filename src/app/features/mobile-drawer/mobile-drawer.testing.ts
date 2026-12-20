import { signal, type Type } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  HxGroupedFooter,
  HxGroupedGroup,
  HxGroupedIcon,
  HxGroupedList,
  HxGroupedRow,
  HxGroupedValue,
} from "@gravionlabs/helix-app";
import { HxListRow, HxSelectButton, HxSelectButtonOption } from "@gravionlabs/helix-ui";
import { vi } from "vitest";
import { DocumentService } from "../../core/file/document.service";
import { GitService } from "../../core/git/git.service";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { SettingsService } from "../../core/settings/settings.service";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { MobileDrawerComponent } from "./mobile-drawer.component";

/** The harness of the specs of the drawer: `stubs` stand in for its views. */
export function renderDrawer(
  stubs: Type<unknown>[],
  template: string,
  opts: {
    vaultRoot?: string | null;
    root?: string | null;
    repository?: boolean;
    git?: boolean;
    recent?: string[];
    vaults?: string[];
  } = {},
) {
  const sync = vi.fn();
  const syncState = signal({ phase: "idle", message: "" });
  const path = signal<string | null>("/vault/a.md");
  const open = vi.fn((p: string) => {
    path.set(p);
    return Promise.resolve();
  });
  const openWithDialog = vi.fn().mockResolvedValue(undefined);
  const openFolderWithDialog = vi.fn().mockResolvedValue(undefined);
  const openRecent = vi.fn().mockResolvedValue(true);
  const vaultRoot = opts.vaultRoot === undefined ? "/vault" : opts.vaultRoot;
  const gitAvailable = signal(opts.git ?? false);
  const view = signal<string | null>(null);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path, open, openWithDialog } },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal(vaultRoot),
          root: signal(opts.root === undefined ? vaultRoot : opts.root),
          openFolderWithDialog,
          openRecent,
        },
      },
      {
        provide: GitService,
        useValue: {
          status: signal(opts.repository ? {} : null),
          syncState,
          sync,
          available: gitAvailable,
        },
      },
      {
        provide: SettingsService,
        useValue: { recentVaults: signal(opts.vaults ?? ["/vault", "/other/Work"]) },
      },
      { provide: TabsService, useValue: { activeTab: signal({ view }) } },
      { provide: SwitcherService, useValue: { recentNotes: signal(opts.recent ?? []) } },
    ],
  });
  TestBed.overrideComponent(MobileDrawerComponent, {
    set: {
      imports: [
        HxGroupedFooter,
        HxGroupedGroup,
        HxGroupedIcon,
        HxGroupedList,
        HxGroupedRow,
        HxGroupedValue,
        HxListRow,
        HxSelectButton,
        HxSelectButtonOption,
        ...stubs,
      ],
      templateUrl: undefined,
      styleUrl: undefined,
      template,
    },
  });
  const fixture = TestBed.createComponent(MobileDrawerComponent);
  fixture.detectChanges();
  const drawer = TestBed.inject(MobileDrawerService);
  const el = fixture.nativeElement as HTMLElement;
  const q = (s: string) => el.querySelector<HTMLElement>(s);
  const all = (s: string) => [...el.querySelectorAll<HTMLElement>(s)];
  const text = (s: string) => all(s).map((e) => e.textContent?.trim());
  const click = (s: string) => {
    q(s)!.click();
    fixture.detectChanges();
  };
  const show = () => {
    drawer.open();
    fixture.detectChanges();
  };
  const touch = (type: string, x: number, y: number) => {
    const e = new Event(type, { bubbles: true });
    const t = [{ clientX: x, clientY: y }];
    Object.assign(e, { touches: t, changedTouches: t });
    document.dispatchEvent(e);
    fixture.detectChanges();
  };
  const sections = () => all("hx-select-button button");
  return {
    fixture,
    drawer,
    path,
    view,
    gitAvailable,
    open,
    openWithDialog,
    openFolderWithDialog,
    openRecent,
    sync,
    syncState,
    q,
    all,
    text,
    click,
    show,
    touch,
    sections,
  };
}
