import { Component, Input } from "@angular/core";

export type ChangeKind = "added" | "modified" | "deleted" | "renamed" | "conflicted";

/** A function, not a constant: the translation is loaded after the modules are evaluated. */
const labels = (): Record<ChangeKind, string> => ({
  added: $localize`:@@status.added:New`,
  modified: $localize`:@@status.modified:Changed`,
  deleted: $localize`:@@status.deleted:Deleted`,
  renamed: $localize`:@@status.renamed:Renamed`,
  conflicted: $localize`:@@status.conflicted:Conflict`,
});
const GLYPHS: Record<ChangeKind, string> = {
  added: "＋",
  modified: "●",
  deleted: "−",
  renamed: "→",
  conflicted: "⚠",
};

/** The state of a note as an icon with a tooltip, instead of the letters A/M/D. */
@Component({
  selector: "app-status-icon",
  templateUrl: "./status-icon.component.html",
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    .icon {
      width: 14px;
      text-align: center;
      font-weight: 700;
    }
    .added {
      color: var(--nixe-added-color);
    }
    .modified {
      color: light-dark(var(--h-amber-800), var(--h-amber-300));
    }
    .deleted,
    .conflicted {
      color: var(--nixe-removed-color);
    }
    .renamed {
      color: light-dark(var(--h-blue-700), var(--h-blue-300));
    }
  `,
})
export class StatusIconComponent {
  @Input({ required: true }) kind!: ChangeKind;

  protected get label(): string {
    return labels()[this.kind];
  }

  protected get glyph(): string {
    return GLYPHS[this.kind];
  }
}
