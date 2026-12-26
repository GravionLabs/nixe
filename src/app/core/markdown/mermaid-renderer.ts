import type { Mermaid } from "mermaid";

import { cleanDiagram } from "./sanitize";

let mermaidLoader: Promise<Mermaid> | null = null;

/**
 * Mermaid is large, so it is only loaded once a document contains a diagram. Since Mermaid 13,
 * TeX in labels and the hand-drawn look are plugins; MathJax only loads for a diagram with math.
 */
function loadMermaid(): Promise<Mermaid> {
  return (mermaidLoader ??= Promise.all([
    import("mermaid"),
    import("@mermaid-js/plugin-math"),
    import("@mermaid-js/plugin-hand-drawn"),
  ]).then(async ([{ default: mermaid }, { math }, { handDrawn }]) => {
    await mermaid.registerPlugins([math, handDrawn]);
    return mermaid;
  }));
}

const MAX_CACHE = 200;

/**
 * Replaces `<pre class="mermaid">` placeholders with rendered SVGs.
 * SVGs are cached by source, so re-rendering while typing only renders the
 * diagram that actually changed and the preview doesn't flicker.
 */
export class MermaidRenderer {
  private readonly cache = new Map<string, string>();
  private theme = "";
  private seq = 0;

  async render(root: HTMLElement, dark: boolean): Promise<void> {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>("pre.mermaid"));
    if (!nodes.length) return;

    const mermaid = await loadMermaid();
    // "classic" is what Mermaid 12 and older called "default" and "dark"; line hops are new in 13.
    const theme = dark ? "classic-dark" : "classic";
    // Mermaid keeps one global theme that another renderer (an export) may have changed.
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme, lineHops: false });
    if (theme !== this.theme) {
      this.theme = theme;
      this.cache.clear();
    }
    if (this.cache.size > MAX_CACHE) this.cache.clear();

    for (const node of nodes) {
      // A newer render may already have replaced the content.
      if (!node.isConnected) continue;
      const source = node.textContent ?? "";

      let svg = this.cache.get(source);
      if (svg === undefined) {
        const id = `nixe-mermaid-${++this.seq}`;
        try {
          svg = (await mermaid.render(id, source)).svg;
          this.cache.set(source, svg);
        } catch (err) {
          if (node.isConnected) node.replaceWith(errorBox(node, source, err));
          continue;
        }
      }
      if (!node.isConnected) continue;

      const figure = document.createElement("div");
      figure.className = "mermaid-diagram";
      if (node.dataset["line"]) figure.dataset["line"] = node.dataset["line"];
      figure.dataset["source"] = source;
      figure.innerHTML = svg;
      cleanDiagram(figure);
      node.replaceWith(figure);
    }
  }
}

function errorBox(node: HTMLElement, source: string, err: unknown): HTMLElement {
  const box = document.createElement("div");
  box.className = "mermaid-error";
  if (node.dataset["line"]) box.dataset["line"] = node.dataset["line"];

  const title = document.createElement("strong");
  title.textContent = $localize`:@@mermaid.error:Mermaid error`;
  const message = document.createElement("pre");
  message.textContent = err instanceof Error ? err.message : String(err);
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = $localize`:@@mermaid.source:Source`;
  const code = document.createElement("pre");
  code.textContent = source;
  details.append(summary, code);

  box.append(title, message, details);
  return box;
}
