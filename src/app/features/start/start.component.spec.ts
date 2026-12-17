// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { listen } from "@tauri-apps/api/event";

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { backend, SHARE_PENDING_EVENT } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { setUiLocale } from "../../core/i18n/ui-locale";
import { StartComponent } from "./start.component";

interface Options {
  vault?: string | null;
  notes?: string[];
  vaults?: string[];
  openRecent?: boolean;
}

function render({ vault = null, notes = [], vaults = [], openRecent = true }: Options = {}) {
  const commands = { execute: vi.fn() };
  const doc = { open: vi.fn().mockResolvedValue(undefined) };
  const workspace = { vaultRoot: signal(vault), openRecent: vi.fn().mockResolvedValue(openRecent) };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: CommandRegistry, useValue: commands },
      {
        provide: ShortcutService,
        useValue: {
          keys: (id: string) =>
            ({
              "quick-switcher": ["Ctrl", "O"],
              "new-note": ["Ctrl", "N"],
              "new-link": ["Ctrl", "Alt", "N"],
            })[id] ?? [],
        },
      },
      { provide: SettingsService, useValue: { recentVaults: signal(vaults) } },
      { provide: SwitcherService, useValue: { recentNotes: signal(notes) } },
      { provide: DocumentService, useValue: doc },
      { provide: WorkspaceService, useValue: workspace },
    ],
  });
  TestBed.overrideComponent(StartComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/start/start.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(StartComponent);
  const errors: string[] = [];
  fixture.componentInstance.failed.subscribe((e) => errors.push(e));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(el.querySelectorAll("button"));
  return { commands, doc, workspace, el, errors, buttons, fixture };
}

describe("StartComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    vi.useRealTimers();
    setUiLocale("en-US");
  });

  it.each([
    ["iOS", "Mozilla/5.0 (iPhone)"],
    [
      "Android",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
    ],
  ])("on %s offers clone vault, open file and the device vaults", async (_os, userAgent) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    vi.spyOn(backend, "deviceVaults").mockResolvedValue(["/app/Documents/notes"]);
    const { buttons, el, workspace, fixture } = render({ vaults: ["/old/Documents/gone"] });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(buttons().map((b) => b.textContent!.trim())).toEqual([
        "Clone vault",
        "Open file",
        "notes",
      ]);
    });
    // primary is the button without a severity class
    expect(buttons()[0].classList).not.toContain("hx-button-secondary");
    expect(buttons()[1].classList).toContain("hx-button-secondary");
    expect(el.textContent).toContain("Vaults in Documents");
    expect(el.textContent).not.toContain("Recent vaults");
    expect(el.textContent).not.toContain("drop a file");
    buttons()[2].click();
    expect(workspace.openRecent).toHaveBeenCalledWith("/app/Documents/notes");
    vi.restoreAllMocks();
  });

  it("on iOS shows a skeleton, then an empty state that names the next action", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    vi.spyOn(backend, "deviceVaults").mockResolvedValue([]);
    const { el, fixture } = render();
    expect(el.querySelector('[role="status"] hx-skeleton')).not.toBeNull();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.textContent).toContain("Clone a vault to start");
    });
    expect(el.querySelector("hx-skeleton")).toBeNull();
    vi.restoreAllMocks();
  });

  it("on iOS shows a failed listing with a retry that loads the vaults", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
    const list = vi
      .spyOn(backend, "deviceVaults")
      .mockRejectedValueOnce("no Documents folder")
      .mockResolvedValue(["/app/Documents/notes"]);
    const { el, buttons, errors, fixture } = render();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('hx-message[severity="error"]')?.textContent).toContain(
        "no Documents folder",
      );
    });
    expect(el.querySelector("hx-skeleton")).toBeNull();
    expect(errors).toEqual([]);
    buttons()
      .find((b) => b.textContent!.trim() === "Retry")!
      .click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(buttons().map((b) => b.textContent!.trim())).toContain("notes");
    });
    expect(el.querySelector("hx-message")).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  describe("shared items without a vault", () => {
    const onIphone = (count: number) => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
      vi.spyOn(backend, "deviceVaults").mockResolvedValue([]);
      return vi.spyOn(backend, "shareQueuePending").mockResolvedValue(count);
    };
    const message = (el: HTMLElement) =>
      el.querySelector('hx-message[severity="info"]')?.textContent?.trim() ?? null;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      [1, "1 shared item waits: open or clone a vault, it goes into its inbox."],
      [2, "2 shared items wait: open or clone a vault, they go into its inbox."],
    ])("says that %i wait", async (count, text) => {
      onIphone(count);
      const { el, fixture } = render();
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(message(el)).toBe(text);
      });
    });

    it("says nothing for an empty queue, then what the app found on resume", async () => {
      const pending = onIphone(0);
      let resumed: (e: { payload: number }) => void = () => undefined;
      vi.mocked(listen).mockImplementation((async (_name: string, handler: typeof resumed) => {
        resumed = handler;
        return () => undefined;
      }) as never);
      const { el, fixture } = render();
      await vi.waitFor(() => expect(pending).toHaveBeenCalled());
      fixture.detectChanges();
      expect(message(el)).toBeNull();

      resumed({ payload: 2 });
      fixture.detectChanges();

      expect(listen).toHaveBeenCalledWith(SHARE_PENDING_EVENT, expect.any(Function));
      expect(message(el)).toContain("2 shared items wait");
    });

    it("asks nothing and says nothing in a vault", async () => {
      const pending = onIphone(2);
      const { el, fixture } = render({ vault: "/v" });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(pending).not.toHaveBeenCalled();
      expect(message(el)).toBeNull();
    });
  });

  it("shows today in the language of the UI", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 12));
    expect(render({}).fixture.componentInstance["today"]).toBe("Saturday 5 December");
    setUiLocale("de");
    expect(render({}).fixture.componentInstance["today"]).toBe("Samstag, 5. Dezember");
  });

  it("without a vault offers open folder, clone vault, open file and the recent vaults", () => {
    const { buttons, el } = render({ vaults: ["/home/me/notes", "/home/me/work"] });
    expect(buttons().map((b) => b.textContent!.trim())).toEqual([
      "Open folder",
      "New vault",
      "Clone vault",
      "Open file",
      "notes",
      "work",
    ]);
    expect(el.textContent).toContain("Recent vaults");
    expect(el.textContent).not.toContain("Recent notes");
  });

  it("opens a recent vault and reports one that is gone", async () => {
    const { buttons, workspace, errors } = render({
      vaults: ["/home/me/notes"],
      openRecent: false,
    });
    buttons()[4].click();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(workspace.openRecent).toHaveBeenCalledWith("/home/me/notes");
    expect(errors[0]).toContain("/home/me/notes");
  });

  it("in a vault offers the daily note, new note and quick switcher with their shortcuts, and the recent notes", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 2, 18, 30));
    const { buttons, el } = render({ vault: "/v", notes: ["Inbox/Alpha.md", "Beta.md"] });
    expect(buttons().map((b) => b.textContent!.replace(/\s+/g, " ").trim())).toEqual([
      "Open the daily note Wednesday 2 December",
      "New note Ctrl+N",
      "Quick switcher Ctrl+O",
      "New link Ctrl+Alt+N",
      "Alpha",
      "Beta",
    ]);
    expect(el.textContent).toContain("Recent notes");
    expect(el.textContent).not.toContain("Clone vault");
  });

  it("offers New link only in a vault", () => {
    const { el } = render({ vaults: ["/home/me/notes"] });
    expect(el.textContent).not.toContain("New link");
  });

  it("shows the app icon with the title and the vault name in a vault", () => {
    const { el } = render({ vault: "/home/me/notes" });
    const icon = el.querySelector("img.icon")!;
    expect(icon.getAttribute("src")).toBe("brand/icon.png");
    expect(icon.getAttribute("alt")).toBe("");
    expect(el.querySelector("h1")!.textContent).toBe("Nixe");
    expect(icon.getAttribute("width")).toBe("80");
    expect(el.querySelector(".vault")!.textContent!.trim()).toBe("notes");
  });

  it("has no vault name and no day without a vault", () => {
    const { el } = render({ vaults: ["/home/me/notes"] });
    expect(el.querySelector(".vault")).toBeNull();
    expect(el.querySelector(".detail")).toBeNull();
    expect(el.querySelector("img.icon")).not.toBeNull();
  });

  it("gives every action card an icon and lists the recent notes with one", () => {
    const { el } = render({ vault: "/v", notes: ["Alpha.md", "Beta.md"] });
    expect(el.querySelectorAll(".card svg.glyph path[d]")).toHaveLength(4);
    expect(
      [...el.querySelectorAll(".recent.notes li .hx-list-row-label")].map((n) => n.textContent),
    ).toEqual(["Alpha", "Beta"]);
    expect(el.querySelectorAll(".recent.notes li svg.glyph")).toHaveLength(2);
  });

  it("draws the shortcut of an action with hx-kbd", () => {
    const { el } = render({ vault: "/v" });
    const caps = [...el.querySelectorAll("hx-kbd")].map((k) =>
      [...k.querySelectorAll("kbd")].map((c) => c.textContent),
    );
    expect(caps).toEqual([
      ["Ctrl", "N"],
      ["Ctrl", "O"],
      ["Ctrl", "Alt", "N"],
    ]);
  });

  it("runs the command of an action", () => {
    const { buttons, commands } = render({ vault: "/v" });
    buttons()[0].click();
    buttons()[2].click();
    buttons()[3].click();
    expect(commands.execute.mock.calls).toEqual([["daily-note"], ["quick-switcher"], ["new-link"]]);
  });

  it("opens a recent note from the vault", async () => {
    const { buttons, doc } = render({ vault: "/v", notes: ["Inbox/Alpha.md"] });
    buttons()[4].click();
    await vi.waitFor(() => expect(doc.open).toHaveBeenCalledWith("/v/Inbox/Alpha.md"));
  });

  it("describes the vault app and has no long shortcut list", () => {
    const { el } = render();
    expect(el.textContent).not.toContain("Mermaid");
    expect(el.querySelector("dl")).toBeNull();
  });
});
