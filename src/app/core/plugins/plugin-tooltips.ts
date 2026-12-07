import { Injectable } from "@angular/core";

/** The tooltips of the settings of the plugins, by the page of the plugin and the name of a row. */
@Injectable({ providedIn: "root" })
export class PluginTooltips {
  private readonly pages = new Map<string, Map<string, string>>();

  set(page: string, label: string, tooltip: string): void {
    let labels = this.pages.get(page);
    if (!labels) this.pages.set(page, (labels = new Map()));
    labels.set(label, tooltip);
  }

  remove(page: string): void {
    this.pages.delete(page);
  }

  /** Puts the tooltips of `page` on the labels of the settings view in `host`. */
  apply(page: string, host: HTMLElement): void {
    const labels = this.pages.get(page);
    if (!labels) return;
    for (const label of Array.from(host.querySelectorAll<HTMLElement>(".hx-field-label"))) {
      const tooltip = labels.get(label.textContent?.trim() ?? "");
      if (tooltip && label.title !== tooltip) label.title = tooltip;
    }
  }
}
