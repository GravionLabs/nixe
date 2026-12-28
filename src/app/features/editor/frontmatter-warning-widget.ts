import { WidgetType } from "@codemirror/view";

/** The warning above a frontmatter whose YAML is invalid. */
export class FrontmatterWarningWidget extends WidgetType {
  constructor(private readonly error: string) {
    super();
  }
  override eq(other: FrontmatterWarningWidget): boolean {
    return other.error === this.error;
  }
  override toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-live-frontmatter-warning";
    el.setAttribute("role", "alert");
    el.textContent = $localize`:@@editor.frontmatter.invalid:Invalid frontmatter: ${this.error}:error:`;
    // The space around the box is padding of a wrapper, which the editor measures.
    const space = document.createElement("div");
    space.className = "cm-live-frontmatter-warning-space";
    space.append(el);
    return space;
  }
}
