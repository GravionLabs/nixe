/** An operator of the help: what it inserts, what it shows when that differs, what it does. */
export interface SearchOperator {
  insert: string;
  label?: string;
  text: string;
}

/** The operators the help of the Search view lists. */
export function searchOperators(): readonly SearchOperator[] {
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
    {
      insert: "line:(",
      text: $localize`:@@search.operator.line:notes with a line that holds all terms, for example line:(mix flour)`,
    },
    {
      insert: "section:(",
      text: $localize`:@@search.operator.section:notes with a section, from one heading to the next, that holds all terms`,
    },
    {
      insert: "task:",
      text: $localize`:@@search.operator.task:notes with a task that holds the terms, for example task:(call bank); task:"" finds any task`,
    },
    {
      insert: "task-todo:",
      text: $localize`:@@search.operator.taskTodo:the same among open tasks only`,
    },
    {
      insert: "task-done:",
      text: $localize`:@@search.operator.taskDone:the same among done tasks only`,
    },
    { insert: '""', text: $localize`:@@search.operator.phrase:an exact phrase` },
    {
      insert: "/",
      label: "/…/",
      text: $localize`:@@search.operator.regex:a regular expression over the text of a note, for example /colou?r/`,
    },
    {
      insert: "[",
      label: "[property]",
      text: $localize`:@@search.operator.property:notes with a property in the frontmatter, for example [status]`,
    },
    {
      insert: "[",
      label: "[property:value]",
      text: $localize`:@@search.operator.propertyValue:notes with this value of a property, for example [status:done]`,
    },
  ];
}

/** Offered while the workspace has several folders. */
export function rootOperator(): SearchOperator {
  return {
    insert: "root:",
    text: $localize`:@@search.operator.root:notes of one folder of the workspace, for example root:Wiki`,
  };
}
