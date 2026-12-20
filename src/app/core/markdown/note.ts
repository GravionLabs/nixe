import type { MarkdownIt } from "markdown-it";

import { splitFrontmatter } from "./frontmatter";
import { frontmatterTags, renderPropertiesHtml, toProperties, type Property } from "./properties";

export interface RenderedNote {
  /** Properties panel (and warning) followed by the body; NOT sanitized. */
  html: string;
  /** The rendered body alone (no properties panel); NOT sanitized. */
  body: string;
  properties: Property[];
  /** Frontmatter and inline tags, unique, without the leading `#`. */
  tags: string[];
  /** YAML error message, if the frontmatter was invalid. */
  frontmatterError: string | null;
}

/**
 * Renders `text`. `vaultFiles` and `vaultRoot` let wikilinks and embeds resolve; `notePath` (the
 * vault-relative path of the note) lets them resolve from it, as the index does.
 */
export function renderNote(
  md: MarkdownIt,
  text: string,
  vaultFiles?: readonly string[],
  vaultRoot?: string,
  notePath?: string,
): RenderedNote {
  const fm = splitFrontmatter(text);
  const env: {
    tags?: string[];
    vaultFiles?: readonly string[];
    vaultRoot?: string;
    notePath?: string;
  } = { vaultFiles, vaultRoot, notePath };
  const body = md.render(fm.body, env);
  const properties = toProperties(fm.data);
  const tags = [...new Set([...frontmatterTags(fm.data), ...(env.tags ?? [])])];
  return {
    html: renderPropertiesHtml(properties, fm.error) + body,
    body,
    properties,
    tags,
    frontmatterError: fm.error,
  };
}
