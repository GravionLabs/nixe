/** The operators the help of the Search view lists: what is inserted, and what it does. */
export function searchOperators(): readonly { insert: string; text: string }[] {
  return [
    {
      insert: "tag:#",
      text: $localize`:@@search.operator.tag:notes with a tag, nested tags included`,
    },
    {
      insert: "path:",
      text: $localize`:@@search.operator.path:notes in a folder, for example path:work/`,
    },
    {
      insert: "file:",
      text: $localize`:@@search.operator.file:notes whose file name contains the text, for example file:meeting`,
    },
    {
      insert: "OR ",
      text: $localize`:@@search.operator.or:either of two terms, for example tea OR coffee`,
    },
    {
      insert: "-",
      text: $localize`:@@search.operator.exclude:without what follows, for example -draft or -tag:#old`,
    },
    {
      insert: "(",
      text: $localize`:@@search.operator.group:group terms in parentheses, for example (tea OR coffee) cake`,
    },
    { insert: '""', text: $localize`:@@search.operator.phrase:an exact phrase` },
  ];
}

/** Offered while the workspace has several folders. */
export function rootOperator(): { insert: string; text: string } {
  return {
    insert: "root:",
    text: $localize`:@@search.operator.root:notes of one folder of the workspace, for example root:Wiki`,
  };
}
