/** The sidebar of the guide; `tests/guide.test.ts` fails when a page is missing from it. */
export const guideSidebar = [
  {
    text: "Start",
    items: [
      { text: "The Nixe window", link: "/guide/" },
      { text: "Create a vault", link: "/guide/create-a-vault" },
    ],
  },
  {
    text: "Organize",
    items: [
      { text: "Tasks", link: "/guide/tasks" },
      { text: "Bases", link: "/guide/bases" },
    ],
  },
  {
    text: "Git",
    items: [
      { text: "Git sync", link: "/guide/git-sync" },
      { text: "Changes and history", link: "/guide/changes" },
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
    ],
  },
];
