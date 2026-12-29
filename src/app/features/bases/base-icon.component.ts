import { Component, ElementRef, Input, effect, inject, signal } from "@angular/core";

/** A name as Lucide writes it: words and numbers joined by hyphens. */
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PREFIX = "lucide-";

/** The key of `name` among the icons of Lucide (`arrow-right`: `ArrowRight`); null for no name. */
function iconKey(name: string): string | null {
  const bare = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;
  if (!NAME.test(bare)) return null;
  return bare
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * The Lucide icon of a formula (`icon()`), as large as the text around it and in its color; a name
 * without an icon shows as text. The only file that imports `lucide`: the icons are a chunk of their
 * own, loaded with the first icon.
 */
@Component({
  selector: "app-base-icon",
  templateUrl: "./base-icon.component.html",
  styleUrl: "./base-icon.component.css",
  host: {
    "[class.text]": 'state() === "text"',
    "[attr.role]": 'state() === "text" ? null : "img"',
    "[attr.aria-label]": 'state() === "text" ? null : shown()',
    "[attr.title]": 'state() === "text" ? null : shown()',
  },
})
export class BaseIconComponent {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly shown = signal("");
  /** `text`: there is no icon to show, so the name stands for itself. */
  protected readonly state = signal<"loading" | "icon" | "text">("loading");

  @Input({ required: true }) set name(name: string) {
    this.shown.set(name);
  }

  constructor() {
    effect((onCleanup) => {
      const key = iconKey(this.shown());
      let svg: SVGElement | null = null;
      let replaced = false;
      onCleanup(() => {
        replaced = true;
        svg?.remove();
      });
      if (key === null) {
        this.state.set("text");
        return;
      }
      this.state.set("loading");
      void import("lucide").then(
        ({ createElement, icons }) => {
          if (replaced) return;
          // Own keys only: the name comes from a base.
          const node = Object.hasOwn(icons, key) ? icons[key as keyof typeof icons] : null;
          if (!node) {
            this.state.set("text");
            return;
          }
          svg = createElement(node, { width: "1em", height: "1em", "aria-hidden": "true" });
          this.element.append(svg);
          this.state.set("icon");
        },
        () => {
          if (!replaced) this.state.set("text");
        },
      );
    });
  }
}
