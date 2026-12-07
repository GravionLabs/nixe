import { stringify } from "yaml";

/** The name the dialog fills in for this template. */
export const MIND_MAP_NAME = "mind-map";

/**
 * The script *Mind map of a topic*. `src-tauri/tests/fixtures/mind-map-script.md` is its copy under
 * the name `mind-map`, read by the test of the runner; a spec fails when they differ.
 */
export function mindMapTemplate(name: string): string {
  // Quoted where YAML would read the name as a number or a boolean.
  const written = stringify({ name }).trimEnd();
  return `---
${written}
description: Draw a mind map of a topic from the notes of the vault
harness: claude
tools: [Read, Grep, Glob, Write]
inputs:
  topic:
    description: The topic of the mind map
output:
  target: show
---
Draw a mind map of the topic "{topic}" from the notes of this vault. The current folder is the
vault root.

1. Search the Markdown notes for the topic, its synonyms and related words with Grep and Glob.
   Leave out the folders that start with a dot.
2. Read the notes that match, and the notes they link to when those belong to the topic.
3. Group what you found into a few branches, named in your own words.
4. Write one new note, \`Mind map - <topic>.md\`, in the vault root. In the file name, replace each
   of the characters \\ / : * ? " < > | # ^ [ ] with \`-\`. Look with Glob whether the file exists;
   if it does, add a number to the name (\`Mind map - <topic> 2.md\`) until it is free.

The note has:

- a fenced code block with the language \`mermaid\` that holds a \`mindmap\`: the topic as the root,
  your groups as its branches, short plain labels without brackets, quotes or links;
- below the block, one heading for each group with a list of wikilinks (\`[[Note name]]\`) to the
  notes you used for it. Link only notes that exist and that you read.

Never change, rename or delete an existing note. The new note is the only file you write.

Then answer with the wikilink of the new note and one sentence about what it covers. When no note
is about the topic, write nothing and say so.
`;
}
