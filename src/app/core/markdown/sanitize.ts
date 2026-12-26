/** What HTML from a note may hold. */
import DOMPurify from "dompurify";

import { cssNamesAsset, dropAssetAddresses } from "./asset-refs";

/**
 * The DOMPurify profile. It keeps the TeX source of a math block (`<annotation>`), which its copy
 * button reads. Beyond the defaults it drops what restyles the app or leads away from it.
 */
export const SANITIZE = {
  ADD_TAGS: ["annotation"],
  ADD_ATTR: ["encoding"],
  FORBID_TAGS: ["style", "form", "button", "map", "area"],
  FORBID_ATTR: ["form", "formaction", "action", "usemap"],
};

/** Positions that leave an element inside its place in the note; KaTeX uses `relative`. */
const KEPT_POSITIONS = ["", "static", "relative"];

/** `data-*` attributes the app acts on; a diagram may hold others of Mermaid. */
const APP_ATTRIBUTES = [
  "base",
  "base-embed",
  "drag-collection",
  "drop-collection",
  "drop-top",
  "embed",
  "expanded",
  "highlight",
  "highlight-id",
  "line",
  "line-offset",
  "link-path",
  "source",
  "source-path",
  "src-line",
  "tag",
  "target",
  "wikilink",
  "zoomable",
].map((name) => `data-${name}`);

/** An input is only kept as the box of a task or a property. */
function isForeignInput(node: Element): boolean {
  return (
    node.nodeName.toLowerCase() === "input" &&
    node.getAttribute("type")?.toLowerCase() !== "checkbox"
  );
}

function keepInPlace(node: Element): void {
  if (!node.hasAttribute("style")) return;
  const style = (node as Partial<HTMLElement>).style;
  if (!style) node.removeAttribute("style");
  else if (!KEPT_POSITIONS.includes(style.getPropertyValue("position").toLowerCase())) {
    style.removeProperty("position");
  }
}

/** Removes every `data-*` attribute but those under `prefix`, which get their plain names. */
function keepAppData(node: Element, prefix: string): void {
  const kept: [string, string][] = [];
  for (const name of node.getAttributeNames()) {
    if (!name.startsWith("data-")) continue;
    if (prefix && name.startsWith(prefix)) {
      kept.push([`data-${name.slice(prefix.length)}`, node.getAttribute(name)!]);
    }
    node.removeAttribute(name);
  }
  for (const [name, value] of kept) node.setAttribute(name, value);
}

/**
 * A sanitizer of its own: the shared DOMPurify, which other libraries may use, must not get these
 * rules. `prefix` is the mark of the render in progress, `finish` sees every kept element.
 */
export function createSanitizer(
  finish: (node: Element) => void,
): (html: string, prefix: string) => string {
  const purify = DOMPurify(window);
  let mark = "";
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (isForeignInput(node)) {
      node.remove();
      return;
    }
    keepInPlace(node);
    keepAppData(node, mark);
    // Before `finish`, which writes the addresses of the app.
    dropAssetAddresses(node);
    finish(node);
  });
  return (html, prefix) => {
    mark = prefix;
    return purify.sanitize(html, SANITIZE);
  };
}

/**
 * Takes from a rendered diagram what a label of a note could bring into it: Mermaid keeps its own
 * styles, so the whole profile does not apply.
 */
export function cleanDiagram(diagram: Element): void {
  for (const el of Array.from(diagram.querySelectorAll("*"))) {
    if (["form", "button", "map", "area", "input"].includes(el.localName)) el.remove();
    else if (el.localName === "style" && cssNamesAsset(el.textContent ?? "")) el.remove();
    else {
      for (const name of APP_ATTRIBUTES) el.removeAttribute(name);
      dropAssetAddresses(el);
    }
  }
}
