import { defineConfig } from "vitepress";
import { guideSidebar } from "../guide-sidebar";

// `/<repository>/` on GitHub Pages; the workflow sets SITE_BASE.
const base = process.env["SITE_BASE"] ?? "/";
const REPO_URL = "https://github.com/GravionLabs/nixe";

export default defineConfig({
  title: "Nixe",
  description:
    "A desktop app for a vault of plain Markdown notes: editor, links and backlinks, search, Git sync, and a reader for books, PDFs and saved web pages.",
  lang: "en",
  base,
  cleanUrls: true,
  lastUpdated: false,
  // A link that leads nowhere fails the build.
  ignoreDeadLinks: false,
  head: [["link", { rel: "icon", type: "image/png", href: `${base}logo.png` }]],
  themeConfig: {
    logo: "/logo.png",
    nav: [
      { text: "Guide", link: "/guide/", activeMatch: "^/guide/" },
      { text: "Download", link: "/download" },
      { text: "Changelog", link: `${REPO_URL}/blob/main/CHANGELOG.md` },
      { text: "GitHub", link: REPO_URL },
    ],
    sidebar: { "/guide/": guideSidebar },
    outline: [2, 3],
    search: { provider: "local" },
    editLink: { pattern: `${REPO_URL}/edit/main/site/:path`, text: "Edit this page on GitHub" },
    socialLinks: [{ icon: "github", link: REPO_URL }],
  },
});
