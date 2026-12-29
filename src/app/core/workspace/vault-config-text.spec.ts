import { describe, expect, it } from "vitest";

import {
  configCompletions,
  configDiagnostics,
  firstFault,
  parseJson,
  placeAt,
} from "./vault-config-text";

const at = (text: string, needle: string): number => text.indexOf(needle);

describe("parseJson", () => {
  it("reads JSON and notes the span of every member", () => {
    const text = '{"folders": {"areas": "Areas"}, "links": {"archive": ["pdf"]}}';
    const parsed = parseJson(text);
    expect(parsed.ok && parsed.value).toEqual({
      folders: { areas: "Areas" },
      links: { archive: ["pdf"] },
    });
    if (!parsed.ok) throw new Error("not read");
    const span = parsed.spans.get("folders.areas");
    expect(text.slice(span?.from, span?.to)).toBe('"areas": "Areas"');
    expect(parsed.spans.get("links.archive.0")).toBeDefined();
  });

  it("names a missing comma where the reader stopped", () => {
    const text = '{\n  "language": "de"\n  "folders": {}\n}';
    const parsed = parseJson(text);
    expect(parsed).toMatchObject({ ok: false });
    if (parsed.ok) return;
    expect(parsed.message).toContain("comma may be missing");
    expect(parsed.at.from).toBe(at(text, '"folders"'));
  });

  it.each(["", "{", '{"a":}', '{"a": 1,}', "[1 2]", '{"a": "x', "{} {}", '{"a": tru}'])(
    "refuses %j",
    (text) => {
      expect(parseJson(text).ok).toBe(false);
    },
  );
});

describe("configDiagnostics", () => {
  it("has no fault for a good file", () => {
    const text = '{"schemaVersion": 1, "folders": {"areas": "Areas"}, "future": 1}';
    expect(configDiagnostics(text)).toEqual([]);
  });

  it("marks a syntax fault and nothing else", () => {
    const found = configDiagnostics('{"a": 1 "b": 2}');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("error");
  });

  it("marks a wrong type at its member", () => {
    const text = '{\n  "language": 3,\n  "folders": {}\n}';
    const [fault, ...rest] = configDiagnostics(text);
    expect(rest).toEqual([]);
    expect(text.slice(fault?.from, fault?.to)).toBe('"language": 3');
  });

  it("marks an own role without a description", () => {
    const text = '{"folders": {"mine": {"path": "Mine"}}}';
    const [fault] = configDiagnostics(text);
    expect(fault?.message.length).toBeGreaterThan(0);
    expect(text.slice(fault?.from, fault?.to)).toContain('"mine"');
  });

  it("marks two roles on one folder from the faults of the core", () => {
    const text = '{"folders": {"areas": "X", "projects": "X"}}';
    const found = configDiagnostics(text, [
      { path: "folders.projects", message: "one role per folder" },
    ]);
    expect(found).toHaveLength(1);
    expect(text.slice(found[0]?.from, found[0]?.to)).toBe('"projects": "X"');
  });

  it("puts a fault of a part that is not there on its parent", () => {
    const text = '{"folders": {}}';
    const [fault] = configDiagnostics(text, [{ path: "folders.gone", message: "x" }]);
    expect(text.slice(fault?.from, fault?.to)).toBe('"folders": {}');
  });

  it("names the first error with its line", () => {
    const text = '{\n  "language": 3\n}';
    expect(firstFault(text, configDiagnostics(text))).toMatchObject({ line: 2 });
    expect(firstFault("{}", [])).toBeNull();
  });
});

describe("completion", () => {
  const complete = (before: string, after = "") => {
    const text = before + after;
    return configCompletions(text, before.length);
  };

  it("offers the known keys at the top", () => {
    const result = complete('{\n  "');
    expect(result?.options).toContain("folders");
    expect(result?.options).toContain("inbox");
    expect(result?.from).toBe(5);
  });

  it("offers the standard roles inside folders", () => {
    const result = complete('{"folders": {"');
    expect(result?.options).toContain("areas");
    expect(result?.options).toContain("journal");
  });

  it("offers path and description inside a role", () => {
    expect(complete('{"folders": {"mine": {"')?.options).toEqual(["path", "description"]);
  });

  it("offers the archive formats and the colors as values", () => {
    expect(complete('{"links": {"archive": ["')?.options).toContain("pdf");
    expect(complete('{"links": {"colors": {"Reading": "')?.options).toContain("blue");
  });

  it.each(["daily", "weekly", "monthly"])("offers the section %s and its keys", (section) => {
    expect(complete('{"')?.options).toContain(section);
    expect(complete(`{"${section}": {"`)?.options).toEqual(["folder", "format", "template"]);
  });

  it("offers the keys and values of version 2", () => {
    expect(complete('{"')?.options).toContain("attachments");
    expect(complete('{"newNotes": {"')?.options).toEqual(["folder", "location", "linkFormat"]);
    expect(complete('{"attachments": {"')?.options).toEqual(["folder"]);
    expect(complete('{"newNotes": {"linkFormat": "')?.options).toEqual([
      "shortest",
      "relative",
      "absolute",
    ]);
    expect(complete('{"newNotes": {"location": "')?.options).toEqual(["folder", "current"]);
  });

  it("offers nothing outside a text or for free text", () => {
    expect(complete('{"language": ')).toBeNull();
    expect(complete('{"language": "')).toBeNull();
    expect(placeAt('{"a": 1, ', 9)).toBeNull();
  });

  it("finds the keys after a comma and after a closed object", () => {
    expect(complete('{"folders": {"areas": "A"}, "')?.options).toContain("links");
    expect(complete('{"folders": {"areas": "A", "')?.options).toContain("journal");
  });
});
