// The vault of the demo backend (#400): a few notes that link, tag and embed each other, so the
// tree, the editor, backlinks, tags and search have something to show.

/** The folder the demo opens; the page never touches a disk. */
export const VAULT = "/demo/Notes";
export const HOME_NOTE = `${VAULT}/Home.md`;
/** The fixed clock of the screenshots; also the modification time of every seeded note. */
export const TIME = "2026-11-21T09:00:00Z";

export const NOTES: Record<string, string> = {
  "Home.md": `---
title: Home
tags: [index]
---

# Home

Welcome to the demo vault. Start with [[Projects/Nixe]] or read the [[Daily/2026-11-21|daily note]].

## Contents

- [[Projects/Nixe]]: the app this is about
- [[Projects/Helix]]: the design system
- [[Ideas]]: things to try

#index
`,
  "Ideas.md": `# Ideas

- [ ] A graph of the notes
- [x] Backlinks in the side panel
- [ ] Share a note as a link

## Writing

- [ ] A template for meeting notes

See [[Projects/Nixe]] for the plan. #idea
`,
  "Projects/Nixe.md": `---
tags: [project, app]
status: active
---

# Nixe

Nixe is a **Markdown vault** app for the desktop. It is built with Tauri and Angular.

| Part | Language |
| --- | --- |
| Core | Rust |
| UI | TypeScript |

> [!note] Design
> The UI is built on [[Projects/Helix]].

\`\`\`ts
const answer: number = 42;
\`\`\`

Back to [[Home]]. #project
`,
  "Projects/Helix.md": `# Helix

The design system of Nixe. Used by [[Projects/Nixe]].

Inline math: $e^{i\\pi} + 1 = 0$

## Next

- [ ] Check the contrast of the dark theme

#project #design
`,
  "Daily/2026-11-21.md": `# 2026-11-21

- Wrote the demo backend for [[Projects/Nixe]]
- Look at [[Ideas]] again

#daily
`,
  "Links/Reading/Plain text lasts.md": `---
type: link
url: https://essays.example/plain-text-lasts
title: Plain text lasts
tags: [reading, writing]
saved: 2026-11-20T18:05:00Z
status: unread
site: essays.example
description: Why files outlive the apps that made them.
---

## Notes

## Archive

# Plain text lasts

A file of plain text outlives the app that wrote it. Formats come and go, but **plain text** opens in
any [editor](https://essays.example/editors) on any machine.

Write in plain text, and the words stay yours.
`,
  "Links/Reading/Quiet software.md": `---
type: link
url: https://journal.example/quiet-software
title: Quiet software
tags: [reading, reading/books]
saved: 2026-11-17T07:40:00Z
status: read
site: journal.example
description: Tools that stay out of the way.
---

## Notes

## Archive
`,
  "Links/Recipes/Lentil soup.md": `---
type: link
url: https://kitchen.example/lentil-soup
title: Lentil soup
tags: [food]
saved: 2026-11-19T12:15:00Z
status: unread
site: kitchen.example
description: One pot, forty minutes.
---

## Notes

## Archive
`,
  "Links/Recipes/Sourdough basics.md": `---
type: link
url: https://bakery.example/sourdough-basics
title: Sourdough basics
tags: [food/bread, baking]
saved: 2026-11-12T09:00:00Z
status: read
site: bakery.example
description: Starter, folding and the oven.
---

## Notes

## Archive
`,
  "Links/Release checklist.md": `---
type: link
url: https://handbook.example/release-checklist
title: Release checklist
tags: [work]
saved: 2026-11-15T15:30:00Z
status: unread
site: handbook.example
description: What to look at before shipping.
---

## Notes

## Archive
`,
};
