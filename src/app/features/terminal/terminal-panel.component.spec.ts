// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const xterm = vi.hoisted(() => {
  const instances: unknown[] = [];
  const webgl: unknown[] = [];
  return { instances, webgl, fits: 0, noWebgl: false };
});

vi.mock("@xterm/xterm", () => {
  class Terminal {
    rows = 24;
    cols = 80;
    written: (Uint8Array | string)[] = [];
    disposed = false;
    focused = 0;
    options: Record<string, unknown>;
    addons: unknown[] = [];
    openedIn: HTMLElement | null = null;
    unicode = { activeVersion: "6" };
    modes = { bracketedPasteMode: false };
    keyHandler: (e: KeyboardEvent) => boolean = () => true;
    attachCustomKeyEventHandler(h: (e: KeyboardEvent) => boolean) {
      this.keyHandler = h;
    }
    /** As xterm: bracketed when the program asked for it, then out through `onData`. */
    paste(text: string) {
      this.dataHandler(this.modes.bracketedPasteMode ? `\x1b[200~${text}\x1b[201~` : text);
    }
    dataHandler: (d: string) => void = () => undefined;
    resizeHandler: (s: { rows: number; cols: number }) => void = () => undefined;
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      xterm.instances.push(this);
    }
    loadAddon(addon: { activate?: () => void }) {
      addon.activate?.();
      this.addons.push(addon);
    }
    open(el: HTMLElement) {
      this.openedIn = el;
    }
    focus() {
      this.focused++;
    }
    write(d: Uint8Array | string) {
      this.written.push(d);
    }
    reset() {
      this.written = [];
    }
    dispose() {
      this.disposed = true;
    }
    onData(h: (d: string) => void) {
      this.dataHandler = h;
    }
    onResize(h: (s: { rows: number; cols: number }) => void) {
      this.resizeHandler = h;
    }
  }
  return { Terminal };
});
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => "desktop",
  getHxPlatformKind: (p: string) => p,
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {
      xterm.fits++;
    }
  },
}));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: class {} }));
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    disposed = false;
    lose: () => void = () => undefined;
    constructor() {
      xterm.webgl.push(this);
    }
    activate() {
      if (xterm.noWebgl) throw new Error("WebGL2 not supported");
    }
    onContextLoss(handler: () => void) {
      this.lose = handler;
    }
    dispose() {
      this.disposed = true;
    }
  },
}));

import { SettingsService } from "../../core/settings/settings.service";
import { TerminalBackend } from "../../core/terminal/terminal-backend";
import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { INSERT_NOTE_REFERENCE } from "../../core/commands/terminal.commands";
import { QUIET_MS, TerminalPanelComponent } from "./terminal-panel.component";

interface FakeTerm {
  rows: number;
  cols: number;
  written: (Uint8Array | string)[];
  disposed: boolean;
  focused: number;
  dataHandler: (d: string) => void;
  resizeHandler: (s: { rows: number; cols: number }) => void;
  options: { fontFamily?: string; theme?: { background?: string } };
  addons: unknown[];
  openedIn: HTMLElement;
  unicode: { activeVersion: string };
  modes: { bracketedPasteMode: boolean };
  keyHandler: (e: KeyboardEvent) => boolean;
}

interface FakeWebgl {
  disposed: boolean;
  lose: () => void;
}

class FakeBackend {
  nextId = 1;
  opened: [number, number][] = [];
  written: [number, string][] = [];
  resized: [number, number, number][] = [];
  closed: number[] = [];
  output = new Map<number, (b: Uint8Array) => void>();
  exit = new Map<number, () => void>();
  presets: (string | null)[] = [];
  checks: string[] = [];
  missing: string | null = null;
  installed: string[] = [];
  async installedPresets(ids: readonly string[]) {
    return ids.filter((id) => this.installed.includes(id));
  }
  async checkPreset(id: string) {
    this.checks.push(id);
    if (this.missing) throw this.missing;
  }
  async open(rows: number, cols: number, preset: string | null = null) {
    this.opened.push([rows, cols]);
    this.presets.push(preset);
    return this.nextId++;
  }
  skills: unknown[] = [];
  async checkSkill(_start: unknown) {
    if (this.missing) throw this.missing;
  }
  async openSkill(rows: number, cols: number, start: unknown) {
    this.opened.push([rows, cols]);
    this.skills.push(start);
    return this.nextId++;
  }
  async isEnabled() {
    return true;
  }
  async setEnabled(enabled: boolean) {
    return enabled;
  }
  attached: number[] = [];
  async attach(id: number) {
    this.attached.push(id);
  }
  async write(id: number, data: string) {
    this.written.push([id, data]);
  }
  async resize(id: number, rows: number, cols: number) {
    this.resized.push([id, rows, cols]);
  }
  async close(id: number) {
    this.closed.push(id);
  }
  async onOutput(id: number, h: (b: Uint8Array) => void) {
    this.output.set(id, h);
    return () => this.output.delete(id);
  }
  async onExit(id: number, h: () => void) {
    this.exit.set(id, h);
    return () => this.exit.delete(id);
  }
}

describe("TerminalPanelComponent", () => {
  const terminalEnabled = signal(true);
  const terminalVisible = signal(true);
  const terminalHeight = signal(240);
  const terminalMainAgent = signal("claude");
  const terminalOpenWith = signal<"agent" | "shell">("agent");
  const vaultRoot = signal<string | null>("/v");
  let backend: FakeBackend;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    xterm.instances.length = 0;
    xterm.webgl.length = 0;
    xterm.noWebgl = false;
    document.documentElement.removeAttribute("style");
    terminalEnabled.set(true);
    terminalVisible.set(true);
    terminalHeight.set(240);
    terminalMainAgent.set("claude");
    terminalOpenWith.set("agent");
    vaultRoot.set("/v");
    backend = new FakeBackend();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: TerminalBackend, useValue: backend },
        {
          provide: SettingsService,
          useValue: {
            terminalEnabled,
            terminalVisible,
            terminalHeight,
            terminalMainAgent,
            terminalOpenWith,
            terminalConfirmed: signal(true),
          },
        },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        {
          provide: ShortcutService,
          useValue: { keys: () => ["Ctrl", "`"], aria: () => "Control+`" },
        },
      ],
    });
  });

  function override(): void {
    TestBed.overrideComponent(TerminalPanelComponent, {
      set: { styleUrl: undefined, styles: [] },
    });
  }

  async function render() {
    override();
    const fixture = TestBed.createComponent(TerminalPanelComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.attached).toEqual([1]));
    return { fixture, term: xterm.instances[0] as FakeTerm };
  }

  it("opens a session with the size of the terminal and shows its output", async () => {
    const { term } = await render();
    expect(backend.opened).toEqual([[24, 80]]);
    backend.output.get(1)!(new TextEncoder().encode("hi"));
    expect(term.written).toEqual([new TextEncoder().encode("hi")]);
    expect(term.focused).toBeGreaterThan(0);
  });

  it("has the tabs on the left and the actions in a toolbar of their own", async () => {
    const { fixture } = await render();
    const el: HTMLElement = fixture.nativeElement;
    const tablist = el.querySelector('[role="tablist"]')!;
    const toolbar = el.querySelector('[role="toolbar"]')!;
    expect(tablist.contains(toolbar)).toBe(false);
    // Only tabs and their close buttons are in the tab list.
    expect(tablist.querySelectorAll("button:not([role=tab]):not(.tab-close)")).toHaveLength(0);
    expect(
      Array.from(toolbar.querySelectorAll("button")).map((b) => b.getAttribute("aria-label")),
    ).toEqual(["New terminal", null, "More agents", "Hide terminal"]);
  });

  it("starts the shell from the terminal button and the main agent from the agent button", async () => {
    const { fixture } = await render();
    const el: HTMLElement = fixture.nativeElement;
    expect(backend.presets).toEqual([null]);
    el.querySelector<HTMLButtonElement>("button.action-new")!.click();
    await vi.waitFor(() => expect(backend.presets).toEqual([null, null]));
    const main = el.querySelector<HTMLButtonElement>(".action-agent .hx-split-button-main")!;
    expect(main.textContent?.trim()).toBe("+ Claude");
    main.click();
    await vi.waitFor(() => expect(backend.presets).toEqual([null, null, "claude"]));
    expect(backend.checks).toEqual(["claude"]);
  });

  it("follows the setting for the main agent and lists the others in the menu", async () => {
    const { fixture } = await render();
    const el: HTMLElement = fixture.nativeElement;
    terminalMainAgent.set("copilot");
    fixture.detectChanges();
    const main = el.querySelector<HTMLButtonElement>(".action-agent .hx-split-button-main")!;
    expect(main.textContent?.trim()).toBe("+ Copilot");
    el.querySelector<HTMLButtonElement>(".action-agent .hx-split-button-menu")!.click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((i) => i.textContent?.trim())).toEqual(["Claude"]);
    items[0].click();
    await vi.waitFor(() => expect(backend.presets).toEqual([null, "claude"]));
    terminalMainAgent.set("unknown");
    fixture.detectChanges();
    expect(main.textContent?.trim()).toBe("+ Claude");
  });

  it("shows the agent icon before the title of an agent tab, none for a shell tab", async () => {
    const { fixture } = await render();
    const el: HTMLElement = fixture.nativeElement;
    // The first tab is a shell; the agent button opens Claude.
    el.querySelector<HTMLButtonElement>(".action-agent .hx-split-button-main")!.click();
    await vi.waitFor(() => expect(backend.presets).toEqual([null, "claude"]));
    fixture.detectChanges();
    const tabs = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(2);
    expect(tabs[0].querySelector("svg.tab-icon")).toBeNull();
    const icon = tabs[1].querySelector<SVGSVGElement>("svg.tab-icon")!;
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.getAttribute("width")).toBe("16");
    expect(icon.querySelectorAll("path")).toHaveLength(3);
    expect(tabs[1].textContent?.trim()).toBe("Claude");
  });

  it("shows the icon of the main agent on the agent button and of each agent in the menu", async () => {
    const { fixture } = await render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector(".action-agent .nixe-icon-asterisk")).not.toBeNull();
    terminalMainAgent.set("copilot");
    fixture.detectChanges();
    expect(el.querySelector(".action-agent .nixe-icon-plane")).not.toBeNull();
    el.querySelector<HTMLButtonElement>(".action-agent .hx-split-button-menu")!.click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((i) => i.textContent?.trim())).toEqual(["Claude"]);
    expect(
      items[0].querySelector(".nixe-icon-asterisk") ??
        items[0].classList.contains("nixe-icon-asterisk"),
    ).toBeTruthy();
  });

  it("opens a shell tab for a missing CLI", async () => {
    const { fixture } = await render();
    backend.missing = "Claude Code is not installed.";
    fixture.nativeElement.querySelector(".action-agent .hx-split-button-main").click();
    await vi.waitFor(() =>
      expect(TestBed.inject(TerminalService).notice()).toBe("Claude Code is not installed."),
    );
    await vi.waitFor(() => expect(backend.presets).toEqual([null, null]));
    expect(TestBed.inject(TerminalService).tabs()).toHaveLength(2);
  });

  it("sends the input to the session and its size changes", async () => {
    const { term } = await render();
    term.dataHandler("ls\r");
    term.resizeHandler({ rows: 10, cols: 50 });
    expect(backend.written).toEqual([[1, "ls\r"]]);
    expect(backend.resized).toEqual([[1, 10, 50]]);
  });

  it("keeps the session while the panel is hidden and shown again", async () => {
    const { fixture } = await render();
    terminalVisible.set(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.classList.contains("open")).toBe(false);
    terminalVisible.set(true);
    fixture.detectChanges();
    expect(backend.opened).toHaveLength(1);
    expect(backend.closed).toEqual([]);
  });

  it("hides the panel with the button at the end of the tab row and keeps tabs and sessions", async () => {
    const { fixture, term } = await render();
    const el = fixture.nativeElement as HTMLElement;
    const hide = el.querySelector<HTMLButtonElement>('button[aria-label="Hide terminal"]')!;
    expect(el.querySelector(".actions")!.lastElementChild).toBe(hide);
    expect(hide.getAttribute("aria-keyshortcuts")).toBe("Control+`");
    const tabs = TestBed.inject(TerminalService).tabs();
    hide.click();
    fixture.detectChanges();
    expect(terminalVisible()).toBe(false);
    expect(el.classList.contains("open")).toBe(false);
    TestBed.inject(CommandRegistry).execute("toggle-terminal");
    fixture.detectChanges();
    expect(el.classList.contains("open")).toBe(true);
    expect(TestBed.inject(TerminalService).tabs()).toBe(tabs);
    expect(backend.opened).toHaveLength(1);
    expect(backend.closed).toEqual([]);
    expect(term.disposed).toBe(false);
    expect(xterm.instances).toHaveLength(1);
  });

  it("starts no session while the panel was never shown", async () => {
    terminalVisible.set(false);
    override();
    const fixture = TestBed.createComponent(TerminalPanelComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(backend.opened).toEqual([]);
    terminalVisible.set(true);
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.opened).toHaveLength(1));
  });

  it("closes the session when the component goes away", async () => {
    const { fixture, term } = await render();
    fixture.destroy();
    expect(backend.closed).toEqual([1]);
    expect(term.disposed).toBe(true);
  });

  it("ends the session of a vault and starts a new one in the next vault", async () => {
    const { fixture } = await render();
    vaultRoot.set("/w");
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.opened).toHaveLength(2));
    expect(backend.closed).toEqual([1]);
  });

  it("starts a new shell on a key after the process ended", async () => {
    const { term } = await render();
    backend.exit.get(1)!();
    expect(backend.closed).toEqual([1]); // the exited session is closed (#1650)
    expect(String(term.written.at(-1))).toContain("process ended");
    term.dataHandler("x");
    await vi.waitFor(() => expect(backend.opened).toHaveLength(2));
  });

  it("starts the skill of a skill tab once, and a shell after it ended (#1123)", async () => {
    const { fixture } = await render();
    const start = { agent: "claude", skill: "vault-clip", args: "https://x" };
    expect(await TestBed.inject(TerminalService).openSkill(start)).toBe(true);
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.skills).toEqual([start]));
    expect(backend.presets).toEqual([null]);
    expect(fixture.nativeElement.textContent).toContain("vault-clip");
    const term = xterm.instances[1] as FakeTerm;
    await vi.waitFor(() => expect(backend.exit.has(2)).toBe(true));
    backend.exit.get(2)!();
    term.dataHandler("x");
    await vi.waitFor(() => expect(backend.presets).toEqual([null, null]));
    expect(backend.skills).toHaveLength(1);
  });

  it("shows an error when the session cannot start", async () => {
    backend.open = async () => {
      throw "the terminal is turned off in the settings";
    };
    override();
    const fixture = TestBed.createComponent(TerminalPanelComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain("turned off");
    });
  });

  it("opens a second session in a new tab and keeps each tab's output", async () => {
    const { fixture, term } = await render();
    const service = TestBed.inject(TerminalService);
    TestBed.inject(CommandRegistry).execute("new-terminal-tab");
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.attached).toEqual([1, 2]));
    const second = xterm.instances[1] as FakeTerm;
    backend.output.get(1)!(new TextEncoder().encode("one"));
    backend.output.get(2)!(new TextEncoder().encode("two"));
    expect(term.written).toEqual([new TextEncoder().encode("one")]);
    expect(second.written).toEqual([new TextEncoder().encode("two")]);
    second.dataHandler("a");
    service.selectTab(1);
    fixture.detectChanges();
    term.dataHandler("b");
    expect(backend.written).toEqual([
      [2, "a"],
      [1, "b"],
    ]);
    const screens = fixture.nativeElement.querySelectorAll(".screens > div");
    expect([screens[0].style.display, screens[1].style.display]).toEqual(["", "none"]);
    expect(backend.closed).toEqual([]);
  });

  it("ends the session of a closed tab only, and the panel stays open and empty", async () => {
    const { fixture, term } = await render();
    const service = TestBed.inject(TerminalService);
    service.newTab();
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.attached).toEqual([1, 2]));
    TestBed.inject(CommandRegistry).execute("close-terminal-tab");
    fixture.detectChanges();
    expect(backend.closed).toEqual([2]);
    expect((xterm.instances[1] as FakeTerm).disposed).toBe(true);
    expect(service.activeKey()).toBe(1);
    service.closeTab();
    fixture.detectChanges();
    expect(backend.closed).toEqual([2, 1]);
    expect(term.disposed).toBe(true);
    expect(service.tabs()).toEqual([]);
    expect(terminalVisible()).toBe(true);
    expect(backend.opened).toHaveLength(2);
    const button = fixture.nativeElement.querySelector(".empty button") as HTMLButtonElement;
    expect(button.textContent).toContain("New terminal");
    button.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.opened).toHaveLength(3));
  });

  it("opens xterm in an element without padding, inside the padded terminal background", async () => {
    const { fixture, term } = await render();
    const screen = fixture.nativeElement.querySelector(".screens > div") as HTMLElement;
    expect(term.openedIn.parentElement).toBe(screen);
    expect(term.openedIn.style.padding).toBe("");
    expect(screen.style.padding).toBe("4px 8px");
    expect(screen.style.background).toBe("var(--nixe-term-bg)");
  });

  it("measures characters with Unicode 11 and renders with WebGL", async () => {
    const { term } = await render();
    expect(term.unicode.activeVersion).toBe("11");
    expect(term.addons).toContain(xterm.webgl[0]);
  });

  it("keeps working without WebGL", async () => {
    xterm.noWebgl = true;
    const { term } = await render();
    expect((xterm.webgl[0] as FakeWebgl).disposed).toBe(true);
    term.dataHandler("a");
    expect(backend.written).toEqual([[1, "a"]]);
  });

  it("drops the WebGL renderer after a lost context and refits", async () => {
    const { term } = await render();
    const webgl = xterm.webgl[0] as FakeWebgl;
    const fits = xterm.fits;
    webgl.lose();
    expect(webgl.disposed).toBe(true);
    expect(xterm.fits).toBeGreaterThan(fits);
    expect(term.disposed).toBe(false);
  });

  it("gets the resolved font and colors, and follows a change in every open terminal", async () => {
    const style = document.documentElement.style;
    style.setProperty("--nixe-font-mono", "Fira Code, monospace");
    style.setProperty("--nixe-term-bg", "#fbfbf9");
    const { fixture, term } = await render();
    expect(term.options.fontFamily).toBe("Fira Code, monospace");
    expect(term.options.theme?.background).toBe("#fbfbf9");
    TestBed.inject(TerminalService).newTab();
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.attached).toEqual([1, 2]));
    const fits = xterm.fits;
    style.setProperty("--nixe-term-bg", "#111214");
    await vi.waitFor(() => expect(term.options.theme?.background).toBe("#111214"));
    expect((xterm.instances[1] as FakeTerm).options.theme?.background).toBe("#111214");
    expect(xterm.fits).toBeGreaterThan(fits);
  });

  it("follows a font of a theme or the settings, a style element in the head", async () => {
    const { term } = await render();
    const css = document.createElement("style");
    css.textContent = ":root{--nixe-font-mono:Theme Mono}";
    document.head.append(css);
    try {
      await vi.waitFor(() => expect(term.options.fontFamily).toBe("Theme Mono"));
      css.textContent = ":root{--nixe-font-mono:Other Mono}";
      await vi.waitFor(() => expect(term.options.fontFamily).toBe("Other Mono"));
      css.remove();
      await vi.waitFor(() => expect(term.options.fontFamily).toBe("monospace"));
    } finally {
      css.remove();
    }
  });

  it("opens the main agent as the first tab, with its icon (#1361)", async () => {
    backend.installed = ["claude", "copilot"];
    terminalMainAgent.set("copilot");
    const { fixture } = await render();
    expect(backend.presets).toEqual(["copilot"]);
    fixture.detectChanges();
    const tab = fixture.nativeElement.querySelector('[role="tab"]') as HTMLElement;
    expect(tab.textContent?.trim()).toBe("Copilot");
    expect(tab.querySelector("svg.tab-icon")).not.toBeNull();
  });

  it("opens the main agent again when the panel is shown after its last tab was closed (#1361)", async () => {
    backend.installed = ["claude"];
    const { fixture } = await render();
    const service = TestBed.inject(TerminalService);
    expect(backend.presets).toEqual(["claude"]);
    service.closeTab();
    fixture.detectChanges();
    // Still shown: the panel stays empty.
    await fixture.whenStable();
    expect(service.tabs()).toEqual([]);
    service.toggle();
    fixture.detectChanges();
    service.toggle();
    fixture.detectChanges();
    await vi.waitFor(() => expect(backend.presets).toEqual(["claude", "claude"]));
    expect(service.tabs().map((t) => t.title)).toEqual(["Claude"]);
  });

  describe("typed text (#1362)", () => {
    const bytes = (s: string) => new TextEncoder().encode(s);

    it("types the text into the shown shell once its output is quiet, and focuses it", async () => {
      const { term } = await render();
      const service = TestBed.inject(TerminalService);
      backend.output.get(1)!(bytes("$ "));
      const focused = term.focused;
      await service.insertText("@Notes/a.md ");
      // Not before the output has been quiet.
      expect(backend.written).toEqual([]);
      await vi.waitFor(() => expect(backend.written).toEqual([[1, "@Notes/a.md "]]), {
        timeout: QUIET_MS * 5,
      });
      expect(term.focused).toBeGreaterThan(focused);
      expect(service.pendingInput().size).toBe(0);
      // A ready session takes the next text at once.
      await service.insertText("x");
      await vi.waitFor(() => expect(backend.written).toHaveLength(2));
    });

    it("waits until an agent asks for bracketed paste, then pastes bracketed", async () => {
      backend.installed = ["claude"];
      const { term } = await render();
      expect(backend.presets).toEqual(["claude"]);
      const service = TestBed.inject(TerminalService);
      await service.insertText('@"My note.md" ');
      backend.output.get(1)!(bytes("Welcome"));
      await new Promise((r) => setTimeout(r, QUIET_MS * 2));
      expect(backend.written).toEqual([]);
      term.modes.bracketedPasteMode = true;
      backend.output.get(1)!(bytes("> "));
      await vi.waitFor(
        () => expect(backend.written).toEqual([[1, '\x1b[200~@"My note.md" \x1b[201~']]),
        { timeout: QUIET_MS * 5 },
      );
    });

    it("lets the shortcut of the command through to the app, not to the shell", async () => {
      const { term } = await render();
      TestBed.inject(CommandRegistry).register({
        id: INSERT_NOTE_REFERENCE,
        group: "View",
        title: "Reference the note in the terminal",
        keys: ["Mod+Alt+R"],
        run: () => undefined,
      });
      const key = (init: KeyboardEventInit) =>
        term.keyHandler(new KeyboardEvent("keydown", { key: "r", code: "KeyR", ...init }));
      expect(key({ ctrlKey: true, altKey: true })).toBe(false);
      expect(key({ ctrlKey: true })).toBe(true);
      expect(key({})).toBe(true);
    });
  });

  it("is resized by the keys and the drag, and the height is stored", async () => {
    const { fixture } = await render();
    const bar = fixture.nativeElement.querySelector("[role=separator]") as HTMLElement;
    expect(bar.getAttribute("aria-orientation")).toBe("horizontal");
    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }));
    expect(terminalHeight()).toBe(256);
    const pointer = (type: string, clientY: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(e, { clientY, button: 0, pointerId: 1 });
      return e;
    };
    bar.dispatchEvent(pointer("pointerdown", 500));
    bar.dispatchEvent(pointer("pointermove", 450));
    bar.dispatchEvent(pointer("pointerup", 450));
    bar.dispatchEvent(pointer("pointermove", 0));
    expect(terminalHeight()).toBe(306);
  });
});
