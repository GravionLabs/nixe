# Nixe Test Documents

[[_TOC_]]

## Mermaid

- [Mermaid examples](mermaid.md)
- [Mermaid in the "Azure DevOps" section](mermaid.md#azure-devops-format)

## Math

- [LaTeX formulas](math.md)

## Callouts

- [Callouts, highlights and comments](callouts.md)

## Properties and tags

- [Frontmatter properties and #tags](properties.md)
- [Invalid frontmatter](invalid-frontmatter.md)

## Links

- [All link types](links.md)
- [Azure DevOps wiki](wiki/Home.md)

## Code

```ts
export function greet(name: string): string {
  return `Hello ${name}!`;
}
```

- [x] Viewer
- [x] Mermaid
- [ ] World domination

## Books

- `books/sample.epub`: a two-chapter book with a table of contents (the reader specs and the demo).
- `books/script.epub`: the same book with an inline `<script>` and an `onclick` in chapter 1, both of which set `data-script-ran` on the page; the reader must not run them (ADR 0009).
- `books/long.epub`: the sample book with chapters of 60 paragraphs (the e2e checks of the columns and of the position after a resize).
- `books/colors.epub`: one chapter with text colors from a `<style>` and from `style` attributes, a table cell with a background, an element with a background image, an image and an SVG (the e2e check of the text colors).

## Web pages

`web/` has saved pages for the tests of `nixe clip` ([docs/links.md](../docs/links.md)): `article.html`,
`no-article.html` (no readable content), `no-title.html` and `latin1.html` (ISO-8859-1, not UTF-8).

## Bases

`bases/list.base` is a base with `list` views as Obsidian writes them, with `markers`,
`indentProperties` and `separator`: a Rust test answers each view and a spec checks that the editor
reports nothing on it.

## Vault profiles

`vault-profiles/` has the golden vaults of the profile engine: each `<profiles>-<language>/` is what
the script of `vault-setup` makes (`Update-GoldenVaults.ps1` regenerates them), compared with
`vault::profile::apply` in a Rust test ([docs/backend/vault-profiles.md](../docs/backend/vault-profiles.md)).

## Plugins

`plugins/number-headings-obsidian/` is [Number Headings](https://github.com/onlyafly/number-headings-obsidian)
1.16.0 (MIT, `LICENSE`) for the tests of the plugin host ([docs/plugins.md](../docs/plugins.md)): `manifest.json`
and `main.js` of the release, unchanged; never edit or format them.
