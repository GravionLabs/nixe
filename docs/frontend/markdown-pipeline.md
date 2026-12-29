# Markdown → HTML pipeline

`MarkdownService.render()` is the only place Markdown becomes HTML. It's a pure
function of `(text, RenderContext)` — no Angular DI beyond what's needed to register
the DOMPurify hook once in the constructor — which is why it's covered by
`markdown-renderer.spec.ts` without a TestBed.

```mermaid
flowchart LR
    Text["Raw Markdown text"] --> MDIt["markdown-it"]

    subgraph plugins["markdown-it plugins (createMarkdownRenderer)"]
        Anchor["markdown-it-anchor\n(GitHub/ADO-style slugs)"]
        Footnote["markdown-it-footnote"]
        Tasks["markdown-it-task-lists"]
        AdoMermaid["adoMermaidPlugin\n(ADO ::: mermaid ::: block)"]
        MermaidFence["mermaidFencePlugin\n(mermaid fence → pre.mermaid)"]
        AdoToc["adoTocPlugin\n(TOC placeholder)"]
        SourceLine["sourceLinePlugin\n(data-line for scroll sync)"]
        Katex["katex plugin (optional)"]
    end

    MDIt --> Anchor --> Footnote --> Tasks --> AdoMermaid --> MermaidFence --> AdoToc --> SourceLine
    SourceLine -. "if math enabled" .-> Katex

    SourceLine --> RawHtml["Unsanitized HTML string"]
    Katex --> RawHtml
    RawHtml --> Purify["DOMPurify.sanitize()"]
    Purify -- "afterSanitizeAttributes hook" --> Images["<img src> rewritten to\nconvertFileSrc(...)"]
    Images --> Sanitized["Sanitized HTML"]
    Sanitized --> Viewer["ViewerComponent: el.innerHTML = html"]
    Viewer --> MermaidRender["MermaidRenderer.render()\nreplaces <pre class=mermaid> with SVG"]
```

## What a note's HTML may hold

Notes and script results may hold raw HTML, so the sanitizer
(`core/markdown/sanitize.ts`) is stricter than the DOMPurify defaults:

- no `<style>`, `<form>`, `<button>`, `<map>` or `<area>`, and no `<input>` but a checkbox;
- an inline `style` keeps no `position` other than `static` and `relative` (KaTeX uses the latter);
- no `data-*` attribute written in the note. The app acts on these (which file a checkbox writes to,
  where a link leads), so the renderer writes its own ones under a mark that is new for every render
  (`app-attributes.ts`) and the sanitizer keeps only those. A new attribute of a markdown-it token is
  marked by itself; a plugin that builds HTML as text writes the name with `appData()`.

`MarkdownService.sanitizeHtml(html, context)` cleans HTML that is not part of a note with the same
sanitizer: the same profile, and images resolved as in the note `context.filePath`. It reads no Markdown
and keeps no `data-*` attribute at all. Its caller is `BaseHtmlComponent`
(`features/bases/base-html.component.ts`), which shows [`html()`](../bases.md#html) of a base; the HTML
comes from a `.base` file or a `base` block, which may be shared, so it is trusted no more than a note.

Mermaid renders after the sanitizer and keeps its own styles; `cleanDiagram` takes forms, inputs,
image maps and the app's attributes out of the finished diagram. The sanitizer is an own DOMPurify
instance, so these rules do not reach other users of the library.

Two more limits hold outside the DOM: the CSP has `form-action 'none'`, and the windows of the app
navigate to the app only (`src-tauri/src/navigation.rs`).

## Two renderer instances, not one

`createMarkdownRenderer` is only re-invoked when the *math* toggle changes; the
`math: boolean` key doubles as a tiny two-entry cache (`renderers: Map<boolean,
MarkdownIt>`) so toggling LaTeX doesn't rebuild the whole markdown-it pipeline on
every keystroke, only the (rare) toggle itself pays that cost.

## Images: a second, later resolution pass

Local image paths can't be resolved inside markdown-it (it only sees text, not the
current file path). Instead:

1. markdown-it renders `<img src="...">` with the src untouched.
2. The sanitizer's `afterSanitizeAttributes` hook — registered once, reading `this.current`
   (the in-flight `RenderContext`) — rewrites any local `src` to a `convertFileSrc(...)`
   URL, resolved relative to the document's folder, or to `wikiRoot` for a leading `/`.

This is the same classification (`classifyHref` in `link-resolver.ts`) used for `<a>`
clicks, so an image path and a link path lead to the same file (see
[state-management.md](state-management.md) for the click side).

## Markdown links and images: the order of the search

A Markdown link or image names the file that the index of the core resolves it to
(`Resolver::resolve_markdown_from`, `vault/resolve.rs`):

1. The folder of the note that holds the link, or the wiki root for a leading `/`. A file there
   always wins.
2. Otherwise, the whole vault (`resolveMarkdownPath` in `wikilink-resolver.ts`): the path or file
   name anywhere, ignoring case; of several files the one nearest to the note, and nothing for a
   tie. A path starting with `./` or `../` is never searched.

A click (`resolveLocalLink`) asks the disk in step 1, also with the Azure DevOps spellings of the
name and, for a leading `/`, as an absolute path of the disk; step 2 is `resolveVaultLink`. An image
takes both steps from the file list of the vault, because a render cannot wait for the disk. So it
shows a file of the vault for a path such as `img.png`, and the asset protocol still serves only
what it was granted. URLs, `file:` URLs, drive paths and notes outside the vault are never
searched. `link-resolver.spec.ts` runs the cases of the Rust tests.

## Wikilinks and embeds: resolved from their note

`resolveWikilink(target, files, source)` (`wikilink-resolver.ts`) follows the rules of the core
(`Resolver::resolve_from`, see [the backend](../backend/README.md#vaultmeta-and-vaultresolve) and
`vault/resolve.rs`), so the reading view, embeds, the link preview and a click agree with the
index: `[[./X]]` and `[[../X]]` resolve against the folder of `source` only, and of several files
with the same name the one nearest to `source` wins (a tie resolves to nothing). `source` is the
vault-relative path of the note that holds the link: `MarkdownService` passes the path of the
rendered note to the plugins (`env.notePath`), an embed resolves from the note that embeds it, the
link preview from the note it was opened from. Without `source` (bases, scripts, plugins) there is
no relative path and an ambiguous name resolves to nothing. `wikilink-resolver.spec.ts` runs the
cases of the Rust tests over `fixtures/vault/`.

The resolver looks a link up in a `FileLookup` (maps by path and by path suffix, ignoring case and
in NFC, like the maps of the core's `Resolver`), so a link costs no pass over the file list. It is
built once per file array, at the first link resolved against that array, and kept in a `WeakMap`
with the array as key. A create, rename or delete puts a new array into
`WorkspaceService.vaultFiles` (the plugin host drops its own on every change of its entries), so
the next link gets a new lookup. A caller passes the same array for every link and never changes
one in place.

## Link preview on hover

Hovering a resolved `[[wikilink]]` shows a popover with the rendered target (the section of
`Note#Heading`, the block of `Note#^id`, or the whole note). It works in the reading view, the
editor (on the `[[…]]` text), the backlinks panel (every row) and on a node of the
[Graph tab](graph.md#pointer-on-a-node). `LinkPreviewService` reads the
note, picks the part with `notePart` (shared with embeds), renders it with the same
`MarkdownService` pipeline and `LinkPreviewComponent` shows it, expanding embeds and diagrams.

- Setting `linkPreview`: `modifier` (default, only with ⌘/Ctrl held) or `always`; toggle it with the
  command "Link preview: always on hover / only with ⌘/Ctrl held".
- The popover opens after a short delay, closes shortly after the pointer leaves the link and the
  popover, and on Esc. It is scrollable, its links open notes (⌘/Ctrl: new tab) and a mouse press on
  it never moves the focus.
- Rendered HTML is cached per note and part until the text of the note (or the vault file list)
  changes; the note is read on each hover to check that.

## Mermaid: two dialects in, one renderer out

Both a plain ```` ```mermaid ```` fence and the Azure DevOps wiki's
`::: mermaid ... :::` block (handled by `adoMermaidPlugin`, which rewrites the block
into a regular fence token with info `"mermaid"`) end up as the same
`<pre class="mermaid">` placeholder. `MermaidRenderer` then:

- lazy-loads the `mermaid` package on first use (it's large), with its plugins for TeX in labels
  (`$$…$$`, MathJax is only fetched for such a diagram) and for `look: handDrawn`,
- renders each placeholder to an SVG, **cached by source text** so retyping
  unrelated parts of the document doesn't re-render unchanged diagrams,
- replaces a failing diagram with an error box showing the message *and* the
  offending source, rather than failing the whole render.

Diagrams keep the colours of Mermaid 11: the themes `classic` and `classic-dark` (Mermaid 13 names
its new ones `default` and `dark`) and no line hops where edges cross. A diagram can set its own
`theme` or `lineHops` in its front matter. Labels are SVG text: the plugin for HTML labels
(`@mermaid-js/plugin-html-labels`) is not registered, so HTML that SVG text cannot show in a label is
not rendered.

The diagram just above this paragraph, and the ones throughout `docs/`, all go through
exactly this path — opening this folder in Nixe is as much an integration test for this
pipeline as it is documentation.

## Code blocks

After each render the viewer calls `decorateCodeBlocks` (`core/markdown/code-blocks.ts`). It wraps every `<pre>` in `.code-block` and adds a tools bar with the language label and a copy button; KaTeX blocks and rendered Mermaid diagrams get the button too. The button copies the source (the Mermaid renderer keeps it in `data-source`; DOMPurify keeps the KaTeX `<annotation>`) and reads "Copied" for 2 s. The bar is `user-select: none`, so it is not part of a selection. The setting "Wrap lines in code blocks" (`wrapCode`, default off) adds `.wrap-code` to the note.
