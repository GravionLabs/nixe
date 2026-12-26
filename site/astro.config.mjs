// The public site: Astro Starlight with the Helix theme, reading the Markdown of `site/` in place
// (docs/site.md).
import { mkdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unified } from "@astrojs/markdown-remark";
import starlight from "@astrojs/starlight";
import helixStarlight from "@gravionlabs/helix-starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import { guideSidebar } from "./guide-sidebar.ts";
import { FOLDERS } from "./src/lib/folders.ts";
import { remarkNixe } from "./src/lib/remark.ts";
import { starlightSidebar } from "./src/lib/sidebar.ts";

const root = fileURLToPath(new URL(".", import.meta.url));
// `/<repository>/` on GitHub Pages; the workflow sets SITE_BASE.
const base = process.env["SITE_BASE"] ?? "/";
const prefix = base.replace(/\/$/, "");
const REPO_URL = "https://github.com/GravionLabs/nixe";
// The host of GitHub Pages; the path is `base`. With it Starlight writes the sitemap.
const SITE = "https://gravionlabs.github.io";
// `public/social-preview.png`, the copy of `.github/social-preview.png` that the site serves.
const SOCIAL_IMAGE = `${SITE}${prefix}/social-preview.png`;

/**
 * A page that has a folder of the same name is written to `<folder>.html`, but its published address
 * is the folder (`/guide/`, `/guide/skills/`), so the file is moved there. Listed before Starlight, so
 * that the files are in place when the search index is made.
 */
const folderIndexes = {
  name: "nixe-folder-indexes",
  hooks: {
    "astro:build:done": ({ dir }) => {
      for (const folder of FOLDERS) {
        mkdirSync(new URL(`${folder}/`, dir), { recursive: true });
        renameSync(new URL(`${folder}.html`, dir), new URL(`${folder}/index.html`, dir));
      }
    },
  },
};

export default defineConfig({
  site: SITE,
  base,
  // `guide/editor.md` is `guide/editor.html`, served at `/guide/editor`. Not `format: "file"`: with
  // it Starlight writes `.html` into every link.
  build: { format: "preserve" },
  markdown: {
    // Astro 7 defaults to Sätteri; remark plugins need the unified processor. No smartypants: the
    // text shows the characters as the app takes them.
    processor: unified({ remarkPlugins: [[remarkNixe, { root, base }]], smartypants: false }),
  },
  integrations: [
    folderIndexes,
    starlight({
      title: "Nixe",
      description:
        "An app for macOS, Windows, Linux, Android and the iPhone for a vault of plain Markdown notes: editor, links and backlinks, search and Git sync.",
      favicon: "/logo.png",
      // The picture of a shared link; crawlers take an absolute address only. Starlight writes
      // `twitter:card` (`summary_large_image`) by itself.
      head: [
        { tag: "meta", attrs: { property: "og:image", content: SOCIAL_IMAGE } },
        { tag: "meta", attrs: { name: "twitter:image", content: SOCIAL_IMAGE } },
      ],
      social: [{ icon: "github", label: "GitHub", href: REPO_URL }],
      editLink: { baseUrl: `${REPO_URL}/edit/main/site/` },
      sidebar: starlightSidebar(guideSidebar),
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      markdown: { processedDirs: ["."] },
      // The canonical link and og:url of the published address.
      routeMiddleware: "./src/route-data.ts",
      components: {
        Hero: "./src/components/Hero.astro",
        MarkdownContent: "./src/components/MarkdownContent.astro",
      },
      plugins: [
        helixStarlight({
          // The teal of the logo; a lighter step on dark ground.
          brand: { light: "#0f766e", dark: "#5eead4" },
          logo: "./public/logo.png",
          nav: [
            { text: "Guide", link: "/guide/" },
            { text: "Download", link: "/download" },
            { text: "Support", link: "/support" },
            { text: "Changelog", link: `${REPO_URL}/blob/main/CHANGELOG.md` },
            { text: "GitHub", link: REPO_URL },
          ],
        }),
        // A link that leads nowhere fails the build. The home link is not checked: the check knows
        // the page by its id only.
        starlightLinksValidator({
          exclude: ({ link }) => link === `${prefix}/`,
        }),
      ],
    }),
  ],
});
