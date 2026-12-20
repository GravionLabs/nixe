/**
 * Asset addresses (`asset:`, `http(s)://asset.localhost`) that note HTML brings along. Only the app
 * makes them: one a note wrote could name a network path, which signs in to its server.
 */

/** A relative address is resolved against a host that is no asset host. */
const BASE = "http://note.invalid/";

/** Attributes whose whole value is an address; a link loads nothing by itself. */
const ADDRESS = new Set(["src", "href", "xlink:href", "poster", "data", "background"]);

function isAsset(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address, BASE);
  } catch {
    return false;
  }
  return url.protocol === "asset:" || /^asset\.localhost\.*$/.test(url.hostname);
}

/** Resolves the escapes of CSS, so `u\72l(` and `\61sset:` read as they load. */
function unescapeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\\(?:([0-9a-f]{1,6})[ \t\n]?|(\r\n|\n)|([\s\S]))/gi, (_, hex, newline, char) => {
      if (newline) return "";
      if (!hex) return char as string;
      const code = Number.parseInt(hex as string, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/** Whether a style or a CSS value names an asset address, in `url()` or as a bare string. */
export function cssNamesAsset(css: string): boolean {
  const text = unescapeCss(css);
  // An address drops tabs and line breaks, so look with and without them.
  return [text, text.replace(/[\t\r\n]/g, "")].some((t) => t.split(/[\s"'(),;{}]+/).some(isAsset));
}

function namesAsset(element: Element, name: string, value: string): boolean {
  if (name === "style") return cssNamesAsset(value);
  if (name === "srcset" || name === "imagesrcset") return value.split(/[\s,]+/).some(isAsset);
  if (name === "href" && element.localName === "a") return false;
  if (ADDRESS.has(name)) return isAsset(value);
  // Presentation attributes of SVG, such as `fill="url(…)"`.
  return /[(\\]/.test(value) && cssNamesAsset(value);
}

/** Removes every attribute of `element` that would load an asset address. */
export function dropAssetAddresses(element: Element): void {
  for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name)!;
    if (!name.startsWith("data-") && namesAsset(element, name, value))
      element.removeAttribute(name);
  }
}
