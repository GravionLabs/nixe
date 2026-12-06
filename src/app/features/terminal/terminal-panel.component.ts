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
import { HxButton, HxSplitButton, HxTooltip, type HxMenuItem } from "@gravionlabs/helix-ui";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";

import { ShortcutService } from "../../core/commands/shortcut.service";
import { SettingsService } from "../../core/settings/settings.service";
import { TerminalBackend } from "../../core/terminal/terminal-backend";
import {
  MIN_TERMINAL_HEIGHT,
  clampTerminalHeight,
  heightAfterKey,
  maxTerminalHeight,
} from "../../core/terminal/terminal-height";
import { TERMINAL_ICON_PATHS } from "../../core/terminal/terminal-icons";
import { terminalLook } from "../../core/terminal/terminal-look";
import {
  TERMINAL_PRESETS,
  sanitizeMainAgent,
  type TerminalPreset,
} from "../../core/terminal/terminal-presets";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { commandErrorMessage } from "../../core/i18n/command-error";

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
}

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
  imports: [HxButton, HxSplitButton, HxTooltip],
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
  private readonly settings = inject(SettingsService);
  private readonly workspace = inject(WorkspaceService);
  private readonly backend = inject(TerminalBackend);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  // Decorator query: signal queries are not registered when the specs run under the JIT compiler.
  @ViewChild("screens", { static: true }) private screens!: ElementRef<HTMLElement>;
  protected readonly error = signal<string | null>(null);
  /** The agent of the one-click button: the setting, or the first preset. */
  protected readonly mainAgent = computed(
    () =>
      TERMINAL_PRESETS.find((p) => p.id === sanitizeMainAgent(this.settings.terminalMainAgent())) ??
      TERMINAL_PRESETS[0],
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
  /** The path data of an icon of a tab, `[]` for a name without an icon. */
  protected iconPaths(name: string): readonly string[] {
    return TERMINAL_ICON_PATHS[name] ?? [];
  }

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
  private readonly ready = signal(false);
  private observer: ResizeObserver | null = null;
  private lookObserver: MutationObserver | null = null;
  private look = terminalLook();
  private drag: { y: number; height: number } | null = null;
  private root: string | null = null;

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
    for (const key of this.runs.keys()) {
      if (!tabs.some((t) => t.key === key)) this.dispose(key);
    }
    if (!shown) return;
    if (tabs.length === 0) this.terminal.seed();
    const active = this.terminal.activeKey();
    for (const tab of this.terminal.tabs()) {
      if (!this.runs.has(tab.key)) this.create(tab.key);
    }
    for (const [key, run] of this.runs) run.el.style.display = key === active ? "" : "none";
    const run = active === null ? undefined : this.runs.get(active);
    if (!run) return;
    this.refit();
    run.term.focus();
    if (run.session === null && !run.starting) void this.start(run);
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
    el.setAttribute("role", "region");
    el.setAttribute(
      "aria-label",
      this.terminal.tabs().find((t) => t.key === key)?.title ?? "Terminal",
    );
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
    };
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
          if (generation === run.generation) term.write(bytes);
        }),
        await this.backend.onExit(id, () => {
          if (generation !== run.generation) return;
          this.releaseListeners(run);
          run.session = null;
          term.write("\r\n[process ended – press a key to start a new shell]\r\n");
          this.terminal.ended(run.key);
        }),
      ];
      if (generation !== run.generation) {
        for (const f of off) f();
        return;
      }
      run.unlisten.push(...off);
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

  protected dragStart(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.drag = { y: event.clientY, height: this.height() };
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    (event.target as HTMLElement).classList.add("dragging");
    event.preventDefault();
  }

  protected dragMove(event: PointerEvent): void {
    if (!this.drag) return;
    // The panel sits at the bottom: dragging up makes it taller.
    this.settings.terminalHeight.set(
      clampTerminalHeight(this.drag.height + (this.drag.y - event.clientY), this.windowHeight()),
    );
  }

  protected dragEnd(event: PointerEvent): void {
    this.drag = null;
    (event.target as HTMLElement).classList.remove("dragging");
  }

  protected key(event: KeyboardEvent): void {
    const next = heightAfterKey(event.key, event.shiftKey, this.height(), this.windowHeight());
    if (next === null) return;
    event.preventDefault();
    this.settings.terminalHeight.set(next);
  }
}
