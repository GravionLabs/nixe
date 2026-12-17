import { Injectable, effect, inject, signal } from "@angular/core";

import { backend } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import type { CssFile } from "./appearance-core";
import {
  MOBILE_MAX_WIDTH,
  RELOAD_MS,
  changed,
  detectPlatform,
  enabledSnippets,
  isMobileOs,
  overridesCss,
} from "./appearance-core";
import { commandErrorMessage } from "../i18n/command-error";

const IDS = {
  theme: "nixe-theme",
  overrides: "nixe-overrides",
  snippets: "nixe-snippets",
} as const;

/**
 * Applies the theme, the CSS snippets, the accent color, the fonts (#114) and
 * the reading width (#1410). The CSS goes into
 * `<style>` elements of the document head, so the theme comes after the app styles, the snippets
 * after the theme and the settings last. The files are read again every few seconds while the
 * window is visible, so an edit shows up without any action. On Android the system bars follow the
 * light or dark theme (#1533).
 */
@Injectable({ providedIn: "root" })
export class AppearanceService {
  private readonly settings = inject(SettingsService);

  readonly themes = signal<CssFile[]>([]);
  readonly snippets = signal<CssFile[]>([]);
  /** The app config directory that holds `themes/` and `snippets/`; empty before it is known. */
  readonly folder = signal("");
  /** Set when the files cannot be read. */
  readonly error = signal<string | null>(null);

  /** True on iOS and on a narrow viewport: `.nixe-mobile` on <html> switches the sizes of `styles.scss` (#153). */
  readonly mobile = signal(false);

  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.watchMobile();
    this.styleSystemBars();
    effect(() => document.documentElement.classList.toggle("nixe-mobile", this.mobile()));
    effect(() => {
      const name = this.settings.appearanceTheme();
      const theme = this.themes().find((t) => t.name === name);
      this.style(IDS.theme, theme?.css ?? "");
    });
    effect(() => {
      const on = enabledSnippets(this.snippets(), this.settings.snippets());
      this.style(IDS.snippets, on.map((f) => f.css).join("\n"));
    });
    effect(() =>
      this.style(
        IDS.overrides,
        overridesCss(
          this.settings.accentColor(),
          this.settings.fontText(),
          this.settings.fontMono(),
          this.settings.textSize(),
          this.mobile(),
          this.settings.limitReadingWidth(),
        ),
      ),
    );
  }

  /** Reads the files once and watches them from now on. */
  async start(): Promise<void> {
    try {
      this.folder.set(await backend.appearanceDir());
    } catch {
      // the folder is only shown
    }
    await this.refresh();
    if (this.timer === null) {
      this.timer = setInterval(() => {
        if (typeof document === "undefined" || document.visibilityState !== "hidden")
          void this.refresh();
      }, RELOAD_MS);
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Reads `themes/` and `snippets/`; only a change updates the signals. */
  async refresh(): Promise<void> {
    try {
      const [themes, snippets] = await Promise.all([
        backend.readAppearance("themes"),
        backend.readAppearance("snippets"),
      ]);
      if (changed(this.themes(), themes)) this.themes.set(themes);
      if (changed(this.snippets(), snippets)) this.snippets.set(snippets);
      this.error.set(null);
    } catch (err) {
      this.error.set(commandErrorMessage(err));
    }
  }

  private styleSystemBars(): void {
    if (detectPlatform(navigator.userAgent) !== "android") return;
    effect(() => {
      // a failure is logged by the invoke wrapper; the icons then follow the system
      void backend.setSystemBarStyle(this.settings.dark()).catch(() => undefined);
    });
  }

  private watchMobile(): void {
    if (isMobileOs()) {
      this.mobile.set(true);
      return;
    }
    const media = window.matchMedia?.(`(max-width: ${MOBILE_MAX_WIDTH}px)`);
    if (!media) return;
    this.mobile.set(media.matches);
    media.addEventListener?.("change", (e) => this.mobile.set(e.matches));
  }

  private style(id: string, css: string): void {
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (!css) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      document.head.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }
}
