import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  signal,
  untracked,
  ViewChild,
} from "@angular/core";
import {
  HxButton,
  HxSplitButton,
  HxSplitter,
  HxTooltip,
  type HxMenuItem,
} from "@gravionlabs/helix-ui";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { INSERT_NOTE_REFERENCE } from "../../core/commands/terminal.commands";
import { SettingsService } from "../../core/settings/settings.service";
import { TerminalBackend } from "../../core/terminal/terminal-backend";
import {
  MIN_TERMINAL_HEIGHT,
  clampTerminalHeight,
  maxTerminalHeight,
} from "../../core/terminal/terminal-height";
import { terminalLook } from "../../core/terminal/terminal-look";
import {
  TERMINAL_PRESETS,
  sanitizeMainAgent,
  type TerminalPreset,
} from "../../core/terminal/terminal-presets";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { panelFocus } from "./terminal-panel-focus";
import { TerminalTabsComponent } from "./terminal-tabs.component";

/** A tab at run time: its terminal and its session. `generation` makes output and exit of an old session ignored. */
interface Run {
  readonly key: number;
  readonly el: HTMLElement;
  readonly term: Terminal;
  readonly fit: FitAddon;
  session: number | null;
  generation: number;
  starting: boolean;
  /** The skill call of the tab has started once; a restart opens the shell instead of running it again. */
  skillStarted: boolean;
  unlisten: (() => void)[];
  /** The program of the session is ready for typed text (#1362): `settle` decides. */
  settled: boolean;
  quiet?: ReturnType<typeof setTimeout>;
  fallback?: ReturnType<typeof setTimeout>;
}

/** The output of a new session has been quiet this long: the program waits for input. */
export const QUIET_MS = 300;
/** A session that never got quiet (or an agent that never asked for bracketed paste) takes text after this. */
export const SETTLE_FALLBACK_MS = 8000;

/** The app shortcuts xterm lets through to the app, because they act on the terminal (#1362). */
const PASS_THROUGH: ReadonlySet<string> = new Set([INSERT_NOTE_REFERENCE]);

/** The icon class of a preset's agent; the split button and its menu take icon classes only. */
function agentIconClass(preset: TerminalPreset): string | undefined {
  return preset.icon ? `nixe-icon-${preset.icon}` : undefined;
}

/**
 * The bottom panel with its terminal tabs. The component stays mounted while the terminal is enabled, so
 * hiding the panel keeps the sessions; the first tab opens when the panel is first shown. A session ends
 * when its tab is closed, the terminal is turned off, the vault changes or the app closes.
 */
@Component({
  selector: "app-terminal-panel",
  imports: [HxButton, HxSplitButton, HxSplitter, HxTooltip, TerminalTabsComponent],
  templateUrl: "./terminal-panel.component.html",
  styleUrl: "./terminal-panel.component.css",
  host: {
    "[class.open]": "terminal.open()",
    "[style.height.px]": "height()",
    "(window:resize)": "onWindowResize()",
  },
})
export class TerminalPanelComponent {
  protected readonly terminal = inject(TerminalService);
  protected readonly shortcuts = inject(ShortcutService);
  protected readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly backend = inject(TerminalBackend);
  private readonly commands = inject(CommandRegistry);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly focus = panelFocus();

  // Decorator query: signal queries are not registered when the specs run under the JIT compiler.
  @ViewChild("screens", { static: true }) private screens!: ElementRef<HTMLElement>;
  protected readonly error = signal<string | null>(null);
  /** The agent of the one-click button: the setting, or the first preset. */
  protected readonly mainAgent = computed(
    () =>
      TERMINAL_PRESETS.find((p) => p.id === sanitizeMainAgent(this.settings.terminalMainAgent())) ??
      TERMINAL_PRESETS[0],
  );
  /** The label of the one-click button: a plus and the name of the main agent. */
  protected readonly agentLabel = computed(
    () => $localize`:@@terminal.agentButton:+ ${this.mainAgent().title}:agent:`,
  );
  /** The other agents, in the menu of the agent button. */
  protected readonly agentMenu = computed<HxMenuItem[]>(() =>
    TERMINAL_PRESETS.filter((p) => p !== this.mainAgent()).map((p) => ({
      label: p.title,
      icon: agentIconClass(p),
      ariaLabel: p.commandTitle,
      command: () => void this.terminal.openPreset(p),
    })),
  );
  /** The icon class of an agent on the split button and in its menu: `agentIconClass` in `styles.scss`. */
  protected agentIconClass(preset: TerminalPreset): string | undefined {
    return agentIconClass(preset);
  }

  protected readonly min = MIN_TERMINAL_HEIGHT;

  private readonly windowHeight = signal(window.innerHeight);
  protected readonly max = () => maxTerminalHeight(this.windowHeight());
  protected readonly height = () =>
    clampTerminalHeight(this.settings.terminalHeight(), this.windowHeight());

  private readonly runs = new Map<number, Run>();
  /** The tab the keyboard moved to: its terminal does not take the focus from the tab list. */
  private roving: number | null = null;
  private readonly ready = signal(false);
  private observer: ResizeObserver | null = null;
  private lookObserver: MutationObserver | null = null;
  private look = terminalLook();
  private root: string | null = null;
  /** The panel was shown at the last `sync`. */
  private shown = false;

  constructor() {
    afterNextRender(() => {
      if (typeof ResizeObserver !== "undefined") {
        this.observer = new ResizeObserver(() => this.refit());
        // The area of the terminals, not the panel: the tab strip takes its height from it.
        this.observer.observe(this.screens.nativeElement);
      }
      this.watchLook();
      this.ready.set(true);
    });

    // Showing the panel opens the first tab; the tabs and the height are followed.
    effect(() => {
      const open = this.terminal.open();
      const ready = this.ready();
      this.terminal.tabs();
      this.terminal.activeKey();
      this.height();
      untracked(() => this.sync(open && ready));
    });

    // Text for a tab (a note reference, #1362) is typed once its program is ready; the tab gets the focus.
    effect(() => {
      this.terminal.pendingInput();
      untracked(() => this.deliver());
    });

    // A session belongs to the vault it started in.
    effect(() => {
      const root = this.workspace.vaultRoot();
      untracked(() => {
        if (this.root !== null && root !== this.root) {
          for (const key of this.runs.keys()) this.dispose(key);
          this.terminal.reset();
        }
        this.root = root;
      });
    });

    inject(DestroyRef).onDestroy(() => {
      this.observer?.disconnect();
      this.lookObserver?.disconnect();
      for (const key of this.runs.keys()) this.dispose(key);
    });
  }

  /** Brings the terminals in line with the tabs: closes the removed, opens the new, shows the active one. */
  private sync(shown: boolean): void {
    const tabs = this.terminal.tabs();
    // Asked first: removing a terminal takes the focus it has with it.
    const focused = this.focus.inPanel();
    let closed = false;
    for (const key of this.runs.keys()) {
      if (tabs.some((t) => t.key === key)) continue;
      this.dispose(key);
      closed = true;
    }
    const showing = shown && !this.shown;
    const hiding = !shown && this.shown;
    this.shown = shown;
    // A panel that is hidden or lost its last tab gives the focus it had back to the note (#1835).
    if (focused && (hiding || (shown && closed && tabs.length === 0))) this.focus.toNote();
    if (!shown) return;
    // A panel shown again without a tab opens the main agent again (#1361).
    if (tabs.length === 0) this.terminal.seed(showing);
    const active = this.terminal.activeKey();
    for (const tab of this.terminal.tabs()) {
      if (!this.runs.has(tab.key)) this.create(tab.key);
    }
    for (const [key, run] of this.runs) run.el.style.display = key === active ? "" : "none";
    const run = active === null ? undefined : this.runs.get(active);
    if (!run) return;
    this.refit();
    if (this.roving !== active) this.focusTerminal(run);
    this.roving = null;
    if (run.session === null && !run.starting) void this.start(run);
    this.deliver();
  }

  /** A click on a tab, also by Enter or Space: the focus goes into its terminal. */
  protected onTabPicked(key: number): void {
    const run = this.runs.get(key);
    if (run) this.focusTerminal(run);
  }

  /** The keyboard moves to another tab: `sync` leaves the focus in the tab list. */
  protected onTabMoved(key: number): void {
    this.roving = key;
  }

  /** Focuses the terminal of `run`, if it is still the shown one after the render. */
  private focusTerminal(run: Run): void {
    this.focus.afterRender(run.term, () => {
      const current = this.runs.get(run.key) === run && this.terminal.activeKey() === run.key;
      return current && this.terminal.open();
    });
  }

  /**
   * Types the waiting text of each tab whose program is ready, as a paste: xterm wraps it in
   * `ESC[200~ … ESC[201~` when the program asked for bracketed paste, else it goes as typed bytes.
   * The shown tab gets the focus at once, also while its text waits.
   */
  private deliver(): void {
    const pending = this.terminal.pendingInput();
    if (pending.size === 0) return;
    const active = this.terminal.activeKey();
    for (const key of pending.keys()) {
      const run = this.runs.get(key);
      if (!run) continue;
      if (key === active && this.terminal.open()) this.focusTerminal(run);
      if (run.session === null || !run.settled) continue;
      const text = this.terminal.takeInput(key);
      if (text !== null) run.term.paste(text);
    }
  }

  /**
   * Waits until the new session of `run` is ready for text: its output has been quiet for `QUIET_MS`,
   * and an agent has asked for bracketed paste (a TUI that reads keys); `SETTLE_FALLBACK_MS` at the latest.
   */
  private settle(run: Run, output: boolean): void {
    if (run.settled) return;
    const done = () => {
      clearTimeout(run.quiet);
      clearTimeout(run.fallback);
      run.settled = true;
      this.deliver();
    };
    if (!output) {
      run.fallback = setTimeout(done, SETTLE_FALLBACK_MS);
      return;
    }
    clearTimeout(run.quiet);
    run.quiet = setTimeout(() => {
      const tab = this.terminal.tabs().find((t) => t.key === run.key);
      const agent = tab?.preset != null || tab?.skill !== undefined;
      if (!agent || run.term.modes.bracketedPasteMode) done();
    }, QUIET_MS);
  }

  /**
   * Follows the variables of the look: the scheme is the class `.app-dark` on `<html>`, themes,
   * snippets and the font setting are `<style>` elements in `<head>` (`AppearanceService`).
   */
  private watchLook(): void {
    this.lookObserver = new MutationObserver(() => this.applyLook());
    this.lookObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    this.lookObserver.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    this.applyLook(); // what changed before the observer ran
  }

  /** Gives the open terminals the current font and colors; a new font changes the cells, so refit. */
  private applyLook(): void {
    const look = terminalLook();
    if (JSON.stringify(look) === JSON.stringify(this.look)) return;
    this.look = look;
    for (const run of this.runs.values()) Object.assign(run.term.options, look);
    this.refit(); // the hidden tabs are fitted when they are shown
  }

  private create(key: number): void {
    const el = document.createElement("div");
    // Created outside the template, so the component styles do not reach it.
    el.style.cssText =
      "height:100%;padding:4px 8px;box-sizing:border-box;background:var(--nixe-term-bg)";
    el.id = `terminal-panel-${key}`;
    el.setAttribute("role", "tabpanel");
    el.setAttribute("aria-labelledby", `terminal-tab-${key}`);
    // xterm opens in an element without padding: FitAddon counts the padding of that parent as
    // room for cells.
    const body = document.createElement("div");
    body.style.cssText = "height:100%;overflow:hidden";
    el.append(body);
    this.screens.nativeElement.append(el);
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      scrollback: 5000,
      allowProposedApi: true, // `term.unicode`
      ...this.look,
    });
    // Unicode 11 widths, as the agent CLIs count them: emoji and many symbols take two cells.
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(body);
    this.useWebgl(term);
    const run: Run = {
      key,
      el,
      term,
      fit,
      session: null,
      generation: 0,
      starting: false,
      skillStarted: false,
      unlisten: [],
      settled: false,
    };
    // The shortcut that types into the terminal reaches the app, not the shell.
    term.attachCustomKeyEventHandler((event) => {
      const command = this.commands.findByKey(event);
      return !(command && PASS_THROUGH.has(command.id));
    });
    term.onData((data) => this.input(run, data));
    term.onResize(({ rows, cols }) => {
      if (run.session !== null)
        void this.backend.resize(run.session, rows, cols).catch(() => undefined);
    });
    this.runs.set(key, run);
  }

  /**
   * The WebGL renderer draws block and box characters itself, so they join. Without WebGL, and after
   * a lost context, xterm renders with the DOM.
   */
  private useWebgl(term: Terminal): void {
    let addon: WebglAddon | undefined;
    try {
      const webgl = (addon = new WebglAddon());
      webgl.onContextLoss(() => {
        webgl.dispose();
        this.refit(); // the DOM renderer has cells of another size
      });
      term.loadAddon(webgl);
    } catch {
      addon?.dispose();
    }
  }

  private refit(): void {
    const key = this.terminal.activeKey();
    const run = key === null ? undefined : this.runs.get(key);
    if (!this.terminal.open() || !run) return;
    try {
      run.fit.fit();
    } catch {
      // the panel has no size yet
    }
  }

  private async start(run: Run): Promise<void> {
    const { term } = run;
    run.starting = true;
    const generation = ++run.generation;
    this.error.set(null);
    try {
      const tab = this.terminal.tabs().find((t) => t.key === run.key);
      const skill = run.skillStarted ? undefined : tab?.skill;
      const id = skill
        ? await this.backend.openSkill(term.rows, term.cols, skill)
        : await this.backend.open(term.rows, term.cols, tab?.preset ?? null);
      if (skill) run.skillStarted = true;
      if (generation !== run.generation) {
        void this.backend.close(id).catch(() => undefined);
        return;
      }
      run.session = id;
      // The shell emits as soon as it runs, so the listeners come first and `attach` starts the output.
      const off = [
        await this.backend.onOutput(id, (bytes) => {
          if (generation !== run.generation) return;
          term.write(bytes);
          this.settle(run, true);
        }),
        await this.backend.onExit(id, () => {
          if (generation !== run.generation) return;
          this.releaseListeners(run);
          run.session = null;
          // The core reaps an exited session itself; closing one that is gone is refused.
          void this.backend.close(id).catch(() => undefined);
          term.write("\r\n[process ended – press a key to start a new shell]\r\n");
          this.terminal.ended(run.key);
        }),
      ];
      if (generation !== run.generation) {
        for (const f of off) f();
        return;
      }
      run.unlisten.push(...off);
      clearTimeout(run.quiet);
      clearTimeout(run.fallback);
      run.settled = false;
      this.settle(run, false);
      await this.backend.attach(id);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    } finally {
      run.starting = false;
    }
  }

  private input(run: Run, data: string): void {
    if (run.session === null) {
      if (!run.starting && this.terminal.open()) void this.start(run);
      return;
    }
    void this.backend
      .write(run.session, data)
      .catch((err) => this.error.set(commandErrorMessage(err)));
  }

  private releaseListeners(run: Run): void {
    for (const off of run.unlisten.splice(0)) off();
  }

  /** Ends the session of a tab and removes its terminal. */
  private dispose(key: number): void {
    const run = this.runs.get(key);
    if (!run) return;
    this.runs.delete(key);
    run.generation++;
    clearTimeout(run.quiet);
    clearTimeout(run.fallback);
    this.releaseListeners(run);
    const id = run.session;
    run.session = null;
    if (id !== null) void this.backend.close(id).catch(() => undefined);
    run.term.dispose();
    run.el.remove();
  }

  protected onWindowResize(): void {
    this.windowHeight.set(window.innerHeight);
    this.refit();
  }
}
