import MarkdownItCtor, { type MarkdownIt } from "markdown-it";
import anchor from "markdown-it-anchor";
import footnote from "markdown-it-footnote";
import taskLists from "markdown-it-task-lists";
import * as katexModule from "@vscode/markdown-it-katex";
import hljs from "highlight.js/lib/common";

import { appDataPlugin } from "./app-attributes";
import { baseFencePlugin } from "./plugins/base-fence.plugin";
import { adoMermaidPlugin } from "./plugins/ado-mermaid.plugin";
import { adoTocPlugin } from "./plugins/ado-toc.plugin";
import { embedPlugin } from "./plugins/embed.plugin";
import { calloutPlugin } from "./plugins/callout.plugin";
import { commentPlugin, highlightPlugin } from "./plugins/highlight-comment.plugin";
import { mermaidFencePlugin } from "./plugins/mermaid-fence.plugin";
import { sourceLinePlugin } from "./plugins/source-line.plugin";
import { wikilinkPlugin } from "./plugins/wikilink.plugin";
import { tagPlugin } from "./plugins/tag.plugin";

export interface RendererOptions {
  /** Enables LaTeX math via KaTeX (`$…$`, `$$…$$`, ```math fences). */
  math: boolean;
  /** Renders ```base fences and `.base` embeds as base blocks instead of code and links. */
  bases?: boolean;
}

type MarkdownItPlugin = (md: MarkdownIt, options?: unknown) => void;

// The KaTeX plugin is CommonJS; depending on the bundler the plugin function
// is either the default export or nested one level deeper.
const katexInterop = katexModule as unknown as {
  default?: MarkdownItPlugin & { default?: MarkdownItPlugin };
};
const katexPlugin: MarkdownItPlugin = (katexInterop.default?.default ??
  katexInterop.default ??
  katexModule) as MarkdownItPlugin;

/** GitHub/Azure-DevOps-style heading slugs: lowercase, punctuation removed, spaces → "-". */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Framework-free markdown-it setup. Output is NOT sanitized. */
export function createMarkdownRenderer(options: RendererOptions): MarkdownIt {
  const md: MarkdownIt = new MarkdownItCtor({
    html: true,
    linkify: true,
    typographer: false,
    highlight: (code, lang) => {
      if (lang && hljs.getLanguage(lang)) {
        try {
          // Returning only the inner HTML lets markdown-it wrap it in <pre><code>
          // including the data-line attribute used for scroll sync.
          return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        } catch {
          // fall through to default rendering
        }
      }
      return "";
    },
  });

  md.use(anchor, { slugify, tabIndex: false })
    .use(footnote)
    .use(taskLists, { enabled: false, label: true })
    .use(adoMermaidPlugin)
    .use(mermaidFencePlugin)
    .use(adoTocPlugin)
    .use(calloutPlugin)
    .use(highlightPlugin)
    .use(commentPlugin)
    .use(tagPlugin)
    .use(embedPlugin, { bases: options.bases })
    .use(wikilinkPlugin)
    .use(sourceLinePlugin)
    .use(appDataPlugin);

  if (options.bases) {
    md.use(baseFencePlugin);
  }
  if (options.math) {
    md.use(katexPlugin, { throwOnError: false, enableFencedBlocks: true });
  }
  return md;
}
