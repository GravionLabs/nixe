/** The sidebar of the guide; `tests/guide.test.ts` fails when a page is missing from it. */
export interface SidebarItem {
  text: string;
  link?: string;
  items?: SidebarItem[];
}

export const guideSidebar: SidebarItem[] = [
  {
    text: "Start",
    items: [
      { text: "The Nixe window", link: "/guide/" },
      { text: "Create a vault", link: "/guide/create-a-vault" },
      { text: "Coming from Obsidian", link: "/guide/obsidian" },
    ],
  },
  {
    text: "Write and find",
    items: [
      { text: "Writing notes", link: "/guide/editor" },
      { text: "Links and backlinks", link: "/guide/links-and-backlinks" },
      { text: "Search and bookmarks", link: "/guide/search" },
      { text: "Daily notes and capture", link: "/guide/daily-notes" },
      { text: "Tasks", link: "/guide/tasks" },
      { text: "Tags", link: "/guide/tags" },
      { text: "Bases", link: "/guide/bases" },
      { text: "Graph and mind map", link: "/guide/graph" },
    ],
  },
  {
    text: "Read and collect",
    items: [
      { text: "Books, PDFs and highlights", link: "/guide/books-and-pdfs" },
      { text: "Saved web pages", link: "/guide/web-links" },
      { text: "Export and print", link: "/guide/export" },
    ],
  },
  {
    text: "Sync",
    items: [
      { text: "Git sync", link: "/guide/git-sync" },
      { text: "Changes and history", link: "/guide/changes" },
      { text: "Nixe on the iPhone", link: "/guide/iphone" },
      { text: "Nixe on Android", link: "/guide/android" },
    ],
  },
  {
    text: "Agents",
    items: [
      { text: "The terminal", link: "/guide/terminal" },
      {
        text: "Skills",
        link: "/guide/skills/",
        items: [
          { text: "Vault skills", link: "/guide/skills/vault" },
          { text: "School skills", link: "/guide/skills/school" },
          { text: "Teaching skills", link: "/guide/skills/teach" },
        ],
      },
      { text: "Agent scripts", link: "/guide/agent-scripts" },
      { text: "Command line and MCP", link: "/guide/command-line" },
    ],
  },
  {
    text: "School and teaching",
    items: [
      { text: "Nixe for school", link: "/guide/school" },
      { text: "Nixe for teachers", link: "/guide/teachers" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: "Keyboard shortcuts", link: "/guide/shortcuts" },
      { text: "Settings", link: "/guide/settings" },
      { text: "Folder roles and configuration", link: "/guide/vault-config" },
      { text: "Themes and appearance", link: "/guide/themes" },
      { text: "Your own vault profiles", link: "/guide/own-profiles" },
      { text: "Questions and answers", link: "/guide/faq" },
    ],
  },
];
