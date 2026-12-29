// @vitest-environment jsdom
import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  currentCompletions,
  startCompletion,
} from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  baseCompletions,
  baseCompletionSource,
  baseDiagnostics,
  unknownFunctions,
} from "./base-completion";

const props = ["status", "my rating", "author"];

/** The completions at the `|` of the text. */
function at(text: string) {
  const pos = text.indexOf("|");
  return baseCompletions(text.replace("|", ""), pos, props);
}
const labels = (r: ReturnType<typeof at>) => r?.options.map((o) => o.label) ?? [];

describe("baseCompletions", () => {
  it("offers the keys of a base at the top level", () => {
    expect(labels(at("fil|"))).toEqual(expect.arrayContaining(["filters", "views", "formulas"]));
  });

  it("offers the keys of a view inside views", () => {
    const r = at("views:\n  - type: table\n    ord|");
    expect(labels(r)).toEqual(expect.arrayContaining(["order", "sort", "groupBy", "name"]));
    expect(r?.from).toBe("views:\n  - type: table\n    ".length);
  });

  it("completes a property name and the file fields in order", () => {
    const r = at("views:\n  - type: table\n    order:\n      - sta|");
    expect(labels(r)).toEqual(expect.arrayContaining(["status", "author", "file.name"]));
    expect(r?.options.find((o) => o.label === "my rating")?.apply).toBe("my rating");
  });

  it("offers the built-in names for a property below summaries of a view", () => {
    const view = "views:\n  - type: table\n    summaries:\n";
    const names = labels(at(`${view}      price: |`));
    expect(names).toEqual([
      "Average",
      "Min",
      "Max",
      "Sum",
      "Median",
      "Stddev",
      "Range",
      "Earliest",
      "Latest",
      "Checked",
      "Unchecked",
      "Empty",
      "Filled",
      "Unique",
    ]);
    expect(labels(at(`${view}      type: |`))).toEqual(names);
    expect(labels(at(`${view}      sta|`))).toEqual(
      expect.arrayContaining(["status", "file.name"]),
    );
    expect(labels(at("summaries:\n  price: |"))).not.toContain("Average");
  });

  it("offers the names of the base before the built-in ones in a view", () => {
    const text =
      "summaries:\n  customAverage: values.mean()\n  Sum: values.length\n" +
      "views:\n  - type: table\n    summaries:\n      price: |";
    const names = labels(at(text));
    expect(names.slice(0, 3)).toEqual(["customAverage", "Sum", "Average"]);
    expect(names.filter((n) => n === "Sum")).toHaveLength(1);
  });

  it("completes values and the functions in a summary of the base, no property", () => {
    const names = labels(at("summaries:\n  own: va|"));
    expect(names).toEqual(expect.arrayContaining(["values", "max", "if"]));
    expect(names).not.toContain("status");
    expect(names).not.toContain("file.name");
    expect(labels(at("summaries:\n  own: 'values.me|"))).toEqual(
      expect.arrayContaining(["mean", "median", "sum", "earliest", "latest"]),
    );
    expect(labels(at("summaries:\n  own: values.filter(va|"))).toEqual(
      expect.arrayContaining(["value", "index", "values"]),
    );
    expect(at("summaries:\n  ow|")).toBeNull();
  });

  it("offers the values of type", () => {
    expect(labels(at("views:\n  - type: |"))).toEqual(["table", "cards", "list", "kanban"]);
    expect(labels(at("views:\n  - type: list\n    markers: |"))).toEqual([
      "bullet",
      "number",
      "none",
    ]);
    expect(labels(at("views:\n  - type: list\n    |"))).toEqual(
      expect.arrayContaining(["markers", "indentProperties", "separator"]),
    );
  });

  it("offers functions with their signature in a filter", () => {
    const r = at("filters:\n  and:\n    - fi|");
    const hasTag = r?.options.find((o) => o.label === "file.hasTag");
    expect(hasTag?.detail).toBe('("a", "b")');
    expect(labels(r)).toContain("if");
  });

  it("brackets a property name that is no identifier in an expression", () => {
    const r = at("formulas:\n  total: my|");
    expect(r?.options.find((o) => o.label === "my rating")?.apply).toBe('note["my rating"]');
  });

  it("offers the functions of a value after a dot", () => {
    expect(labels(at("formulas:\n  x: status.lo|"))).toContain("lower");
  });

  it("offers the file fields after file.", () => {
    expect(labels(at("formulas:\n  x: file.ba|"))).toContain("file.backlinks");
  });

  it("offers the list functions with their signature", () => {
    const options = at("formulas:\n  x: tags.|")?.options ?? [];
    const signature = (name: string) => options.find((o) => o.label === name)?.detail;
    expect(signature("filter")).toBe("(expression)");
    expect(signature("map")).toBe("(expression)");
    expect(signature("reduce")).toBe("(expression, start)");
  });

  it.each([
    ["x: tags.filter(|", ["value", "index"]],
    ["x: tags.map(if(value > 1, |", ["value", "index"]],
    ["x: tags.reduce(acc + [|", ["value", "index", "acc"]],
    // The start of `reduce` is outside, as is what follows the function.
    ["x: tags.reduce(acc + value, |", []],
    ["x: tags.map(value.length) + |", []],
    // The innermost function counts, and its receiver sees the outer one.
    ["x: tags.reduce(tags.map(|", ["value", "index"]],
    ["x: tags.reduce(tags.map(1).length + |", ["value", "index", "acc"]],
    ["x: tags.map(tags.reduce(acc, |", ["value", "index"]],
    // Texts and the quotes of the YAML.
    [`x: 'tags.filter(value == ")" || |`, ["value", "index"]],
    [`x: "tags.filter(value == \\")\\" || |`, ["value", "index"]],
    [`x: '".map(" + |`, []],
    [`x: tags.filter(value == "|`, []],
    // The brackets and quotes of a pattern are none; a `/` behind a value divides.
    ['x: tags.filter(/[)"]\\)/.matches(|', ["value", "index"]],
    ["x: tags.filter(/a(|", []],
    ["x: tags.map(value / 2) + (1 / |", []],
    ["x: tags.map((value) / 2 / |", ["value", "index"]],
  ])("offers in `%s` the names %j", (line, wanted) => {
    const names = (at(`formulas:\n  ${line}`)?.options ?? [])
      .filter((o) => o.type === "variable")
      .map((o) => o.label);
    expect(names).toEqual(wanted);
  });

  it("offers and knows the functions for HTML", () => {
    const options = at("formulas:\n  x: |")?.options ?? [];
    const signature = (name: string) => options.find((o) => o.label === name)?.detail;
    expect([signature("html"), signature("escapeHTML")]).toEqual(["(text)", "(text)"]);
    expect(unknownFunctions('html("<b>" + escapeHTML(title) + "</b>")')).toEqual([]);
  });

  it("offers and knows image()", () => {
    const options = at("formulas:\n  x: |")?.options ?? [];
    expect(options.find((o) => o.label === "image")?.detail).toBe("(x)");
    expect(unknownFunctions("image(cover)")).toEqual([]);
  });

  it("offers and knows icon()", () => {
    const options = at("formulas:\n  x: |")?.options ?? [];
    expect(options.find((o) => o.label === "icon")?.detail).toBe("(name)");
    expect(unknownFunctions('icon("star")')).toEqual([]);
  });

  it("offers matches after a pattern", () => {
    const options = at("formulas:\n  x: /a/.|")?.options ?? [];
    expect(options.find((o) => o.label === "matches")?.detail).toBe("(text)");
  });

  it("offers the names in a filter", () => {
    expect(labels(at("filters:\n  and:\n    - tags.filter(val|"))).toContain("value");
  });

  it("writes a property called like a name of a list function as one of the note", () => {
    const text = "formulas:\n  x: tags.map(val";
    const found = baseCompletions(text, text.length, ["value"])?.options ?? [];
    const property = found.find((o) => o.type === "property" && o.label === "value");
    expect(property?.apply).toBe('note["value"]');
  });

  it("offers nothing in a comment or for a formula name", () => {
    expect(at("# fil|")).toBeNull();
    expect(at("formulas:\n  na|")).toBeNull();
  });
});

// What the editor really shows: CodeMirror filters the options by the text from `from` on.
describe("baseCompletionSource in an editor", () => {
  let view: EditorView | undefined;
  afterEach(() => view?.destroy());

  function editor(expression: string) {
    const doc = `formulas:\n  x: ${expression}`;
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: autocompletion({
          override: [baseCompletionSource(() => props)],
          activateOnTypingDelay: 0,
          interactionDelay: 0,
        }),
      }),
    });
    return view;
  }
  const shown = (v: EditorView) => currentCompletions(v.state).map((o) => o.label);
  function type(v: EditorView, text: string) {
    for (const insert of text) {
      const from = v.state.selection.main.head;
      v.dispatch({
        changes: { from, insert },
        selection: { anchor: from + 1 },
        userEvent: "input.type",
      });
    }
  }

  it.each([
    ["address.", ["keys", "values"]],
    ["address.ke", ["keys"]],
    ["tags[0].", ["keys", "values"]],
    ["tags[0].ke", ["keys"]],
    ["file.properties.", ["keys", "values"]],
    ["status.lo", ["lower"]],
    ["file.ba", ["file.backlinks"]],
  ])("shows after `%s` the options %j", async (expression, wanted) => {
    const v = editor(expression);
    startCompletion(v);
    await vi.waitFor(() => expect(shown(v)).toEqual(expect.arrayContaining(wanted)));
  });

  it("keeps the value when a function of it is accepted", async () => {
    const v = editor("address.ke");
    startCompletion(v);
    await vi.waitFor(() => expect(shown(v)[0]).toBe("keys"));
    expect(acceptCompletion(v)).toBe(true);
    expect(v.state.doc.toString()).toBe("formulas:\n  x: address.keys(");
  });

  it.each([
    ["", "address.ke", "keys"],
    ["", "file.properties.va", "values"],
    ["", "file.ba", "file.backlinks"],
    ["address.city", ".lo", "lower"],
  ])("shows while `%s` is typed on with `%s` the option %s", async (start, typed, wanted) => {
    const v = editor(start);
    // One key at a time, each after the list of the one before it.
    for (const key of typed) {
      type(v, key);
      await vi.waitFor(() => expect(completionStatus(v.state)).not.toBe("pending"));
    }
    await vi.waitFor(() => expect(shown(v)).toContain(wanted));
  });
});

describe("unknownFunctions", () => {
  it("finds an unknown global, method and file function", () => {
    const names = unknownFunctions('foo(1) && a.bar() && file.hasTags("x")').map((f) => f.name);
    expect(names).toEqual(["foo", "bar", "hasTags"]);
  });

  it("accepts the list functions and their names", () => {
    expect(
      unknownFunctions("a.filter(value > 1).map(value + index).reduce(acc + value, null)"),
    ).toEqual([]);
  });

  it("knows random", () => {
    expect(unknownFunctions("random() < 0.5")).toEqual([]);
  });

  it("accepts the access to items and fields", () => {
    const text = [
      "tags[0].lower()",
      'file.name.split(" - ")[1].trim()',
      'address["city"].keys()',
      "note.address.values()",
      "file.properties.keys()",
      "file.properties.isEmpty()",
      "address.file.lower()",
      'this["x"].keys()',
      'this.file.hasTag("a")',
      "tags.map(value.endTime.lower())",
    ].join(" && ");
    expect(unknownFunctions(text)).toEqual([]);
    expect(baseDiagnostics(`formulas:\n  x: ${JSON.stringify(text)}\n`)).toEqual([]);
  });

  it("accepts the supported functions and ignores texts", () => {
    expect(unknownFunctions('if(a.lower().contains("x(y)"), now(), file.hasTag("b"))')).toEqual([]);
  });

  it.each([
    String.raw`/foo(1)"/.matches(file.name)`,
    String.raw`a.replace(/['"(]bar(x)/g, "").split(/[/]foo(/)`,
    String.raw`!/\/foo(a)/i.matches(a) && b`,
  ])("ignores what is inside the pattern of `%s`", (expression) => {
    expect(unknownFunctions(expression)).toEqual([]);
  });

  it.each([
    "a / foo(1) / 2",
    "(a + b) / foo(1) / 2",
    "x[0] / foo(1) / 2",
    '"a" / foo(1) / 2',
    "/a(/.matches(foo(1))",
  ])("finds the function in `%s` at its place", (expression) => {
    const from = expression.indexOf("foo");
    expect(unknownFunctions(expression)).toEqual([{ from, to: from + 3, name: "foo" }]);
  });
});

describe("baseDiagnostics", () => {
  it("has none for a valid base", () => {
    expect(
      baseDiagnostics('filters:\n  and:\n    - file.hasTag("a")\nviews:\n  - type: table\n'),
    ).toEqual([]);
  });

  it("marks a YAML error at its place", () => {
    const text = "views:\n  - type: table\n   name: x\n";
    const [d] = baseDiagnostics(text);
    expect(d?.severity).toBe("error");
    expect(d?.from).toBeGreaterThan(text.indexOf("type"));
  });

  it("marks an unknown function at its place", () => {
    const text = 'filters:\n  and:\n    - file.hasTags("a")\n';
    const [d] = baseDiagnostics(text);
    expect(d?.severity).toBe("error");
    expect(text.slice(d?.from, d?.to)).toBe("hasTags");
    expect(d?.message).toContain("hasTags");
  });

  it("marks an unknown function in a quoted formula", () => {
    const text = 'formulas:\n  x: "foo(1)"\n';
    const [d] = baseDiagnostics(text);
    expect(text.slice(d?.from, d?.to)).toBe("foo");
  });

  it("underlines an unknown function in a summary of the base, and no key", () => {
    const text =
      "summaries:\n  a: values.mean().round(3)\n  b: values.avg()\nviews:\n" +
      "  - type: table\n    summaries:\n      a: b\n    order:\n      - file.nope\n";
    const found = baseDiagnostics(text);
    expect(found.map((d) => d.severity)).toEqual(["error", "warning"]);
    expect(text.slice(found[0]?.from, found[0]?.to)).toBe("avg");
    expect(text.slice(found[1]?.from, found[1]?.to)).toBe("file.nope");
  });

  it("stays fast for 500 lines", () => {
    const views = Array.from(
      { length: 125 },
      (_, i) =>
        `  - type: table\n    name: v${i}\n    filters: 'status == "a"'\n    order:\n      - status\n`,
    ).join("");
    const text = `views:\n${views}`;
    const start = performance.now();
    expect(baseDiagnostics(text)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
