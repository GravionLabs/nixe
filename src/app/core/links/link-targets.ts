const WIKI_HREF = "nixe-wiki:";

/**
 * Carries the target of each wikilink in its `href`: `[innerHTML]` goes through Angular's sanitizer,
 * which drops `data-target` but keeps the address. `html` is already sanitized.
 */
export function keepWikiTargets(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const link of Array.from(template.content.querySelectorAll("a.wikilink[data-target]"))) {
    const target = link.getAttribute("data-target") ?? "";
    link.setAttribute("href", WIKI_HREF + encodeURIComponent(target));
  }
  return template.innerHTML;
}

/** The wikilink target of a link, from `data-target` or the `href` of `keepWikiTargets`. */
export function wikiTargetOf(link: Element): string | null {
  if (!link.classList.contains("wikilink")) return null;
  const target = link.getAttribute("data-target");
  if (target !== null) return target;
  const href = link.getAttribute("href");
  return href?.startsWith(WIKI_HREF) ? decodeURIComponent(href.slice(WIKI_HREF.length)) : null;
}
