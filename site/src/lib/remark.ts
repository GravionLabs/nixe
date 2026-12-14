import { relative } from "node:path";
import { visit } from "unist-util-visit";
import { routeOf } from "./pages.ts";

/** The tags of the site's components that a page may name in its Markdown. */
const COMPONENT = /^<(Screenshot|Downloads)\b([^]*?)\/>$/;

/** A component of a page, as the Markdown names it. */
export interface ComponentUse {
  name: "Screenshot" | "Downloads";
  props: Record<string, string>;
}

const MARKER = /<nixe-component data-use="([^"]*)"><\/nixe-component>/;

/** What stands in the HTML of a page where a component goes. */
export function marker(use: ComponentUse): string {
  const data = Buffer.from(JSON.stringify(use)).toString("base64url");
  return `<nixe-component data-use="${data}"></nixe-component>`;
}

/** The HTML of a page, cut at its markers: text and components by turns, starting with text. */
export function splitComponents(html: string): (string | ComponentUse)[] {
  return html
    .split(new RegExp(MARKER, "g"))
    .map((part, i) =>
      i % 2 ? (JSON.parse(Buffer.from(part, "base64url").toString()) as ComponentUse) : part,
    );
}

/**
 * The address of a link on the built site. A relative link is resolved against the address of its
 * page (the link check accepts no relative one), and a path of the site gets `base`. Another site and
 * an anchor of the same page stay as they are.
 */
export function siteLink(href: string, route: string, base: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return href;
  const prefix = base.replace(/\/$/, "");
  if (href.startsWith("/")) return href.startsWith(`${prefix}/`) ? href : `${prefix}${href}`;
  const url = new URL(href, new URL(route, "https://site.invalid"));
  return `${prefix}${url.pathname}${url.search}${url.hash}`;
}

/**
 * The anchor of a heading as VitePress made it. Starlight's own differs (`sync--tools` for
 * `Sync & Tools`), and links from outside point at the old ones.
 */
export function anchorOf(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036F\p{Cc}]/gu, "")
    .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase();
}

/** The text of a node: what its texts and code spans say. */
function textOf(node: MarkdownNode): string {
  return node.value ?? (node.children ?? []).map(textOf).join("");
}

/** The parts of the Markdown tree (mdast) that the plugin reads and changes. */
export interface MarkdownNode {
  type: string;
  depth?: number;
  url?: string;
  value?: string;
  data?: { hProperties?: Record<string, unknown> };
  children?: MarkdownNode[];
}

/** The parts of the file (vfile) that the plugin reads and changes. */
export interface MarkdownFile {
  path?: string;
  data?: { astro?: { frontmatter?: Record<string, unknown> } };
}

/**
 * What starlight-links-validator reads from the front matter of a rendered page (the page itself is
 * made from the data of the content collection, which this does not change): `slug`, because it takes
 * the address of a page from its place below `src/content/docs` and these pages are elsewhere, and the
 * links of the home page. It checks the links of the hero only, so the ones of the feature cards are
 * listed with them.
 */
function prepareForLinkCheck(frontmatter: Record<string, unknown>, route: string, base: string) {
  frontmatter["slug"] = route.slice(1) || "/";
  const hero = frontmatter["hero"] as { actions?: { link: string }[] } | undefined;
  if (!hero?.actions) return;
  const features = (frontmatter["features"] ?? []) as { link?: string }[];
  const links = [...hero.actions, ...features].flatMap(({ link }) => (link ? [link] : []));
  frontmatter["hero"] = {
    ...hero,
    actions: links.map((link) => ({ link: siteLink(link, route, base) })),
  };
}

/** A `<Screenshot … />` or `<Downloads />` of the Markdown, as the component it asks for. */
export function componentOf(html: string): ComponentUse | null {
  const found = COMPONENT.exec(html.trim());
  if (!found) return null;
  const props = Object.fromEntries(
    [...found[2]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]),
  );
  return { name: found[1] as ComponentUse["name"], props };
}

export interface NixeMarkdownOptions {
  /** The folder of the site; the pages are relative to it. */
  root: string;
  /** The `base` of the site. */
  base: string;
}

/**
 * The remark plugin of the site: links go through {@link siteLink}, the first `# ` heading is dropped
 * because Starlight renders the title itself, and the tags of components become markers that
 * `MarkdownContent.astro` replaces by the components.
 */
export function remarkNixe({ root, base }: NixeMarkdownOptions) {
  return (tree: MarkdownNode, file: MarkdownFile) => {
    if (!file.path) return;
    const entry = relative(root, file.path).replaceAll("\\", "/");
    if (entry.startsWith("../") || entry.startsWith("node_modules/")) return;
    const route = routeOf(entry);
    const frontmatter = file.data?.astro?.frontmatter;
    if (frontmatter) prepareForLinkCheck(frontmatter, route, base);
    const children = tree.children ?? [];
    const title = children.findIndex((node) => node.type === "heading" && node.depth === 1);
    if (title !== -1) children.splice(title, 1);
    const anchors = new Map<string, number>();
    visit(tree, (node: MarkdownNode) => {
      if (node.type === "heading") {
        const anchor = anchorOf(textOf(node));
        const seen = anchors.get(anchor) ?? 0;
        anchors.set(anchor, seen + 1);
        const id = seen ? `${anchor}-${seen}` : anchor;
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
      }
      if ((node.type === "link" || node.type === "definition") && node.url) {
        node.url = siteLink(node.url, route, base);
      }
      if (node.type === "html" && node.value) {
        const use = componentOf(node.value);
        if (use) node.value = marker(use);
      }
    });
  };
}
