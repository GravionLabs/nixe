import "@angular/compiler";
import { describe, expect, it } from "vitest";

import {
  addFile,
  addRole,
  dropEmptyRole,
  fileNameFault,
  formFaults,
  readFields,
  readFiles,
  readRoles,
  removeFile,
  removeRole,
  restoreFile,
  restoreRole,
  roleNameFault,
  setField,
  setFileDescription,
  setFilePath,
  setRoleDescription,
  setRoleFolder,
} from "./vault-config-form";
import { STANDARD_FOLDER_ROLES } from "./vault-config-schema";

const FILE = `{
  "later": { "folders.areas": [1.0, "}"] },
  "folders": {
    "recipes": { "path": "Recipes", "description": "Food", "color": "red" },
    "areas": "Areas",
    "2024": { "path": "Old", "description": "Past" }
  },
  "language": "de"
}
`;

describe("readRoles", () => {
  it("lists the standard roles first, then the own ones in the order of the file", () => {
    const rows = readRoles(FILE)!;
    expect(rows.map((r) => r.role)).toEqual([...STANDARD_FOLDER_ROLES, "recipes", "2024"]);
    expect(rows.find((r) => r.role === "areas")).toMatchObject({ path: "Areas", set: true });
    expect(rows.find((r) => r.role === "inbox")).toMatchObject({ path: "", set: false });
  });

  it("gives null for a draft the table cannot show", () => {
    expect(readRoles("{")).toBeNull();
    expect(readRoles("[]")).toBeNull();
    expect(readRoles('{"folders": 3}')).toBeNull();
    expect(readRoles('{"daily": "x"}')).toBeNull();
    expect(readRoles('{"weekly": []}')).toBeNull();
    expect(readRoles('{"monthly": "YYYY-MM"}')).toBeNull();
  });
});

describe("edits", () => {
  it("replace only the value they name", () => {
    expect(setRoleFolder(FILE, "areas", "Bereiche")).toBe(
      FILE.replace('"areas": "Areas"', '"areas": "Bereiche"'),
    );
    expect(setRoleFolder(FILE, "recipes", "Food")).toBe(
      FILE.replace('"path": "Recipes"', '"path": "Food"'),
    );
    expect(setRoleFolder(FILE, "areas", "Areas")).toBe(FILE);
    expect(setRoleFolder(FILE, "inbox", "")).toBe(FILE);
  });

  it("add a role at the end, with the folders section when it is missing", () => {
    expect(setRoleFolder(FILE, "inbox", "In")).toContain('"Past" },\n    "inbox": "In"\n  },');
    expect(JSON.parse(setRoleFolder("{}", "inbox", "In"))).toEqual({ folders: { inbox: "In" } });
    expect(JSON.parse(addRole('{"folders": {}}', "recipes"))).toEqual({
      folders: { recipes: { path: "", description: "" } },
    });
  });

  it("turn the short form into an object for a description", () => {
    const next = setRoleDescription(FILE, "areas", "Duties");
    expect(next).toContain('"areas": {"path": "Areas", "description": "Duties"}');
    expect(JSON.parse(setRoleDescription(next, "areas", "More")).folders.areas.description).toBe(
      "More",
    );
  });

  it("remove a role with its comma, wherever it stands", () => {
    for (const role of ["recipes", "areas", "2024"]) {
      const folders = JSON.parse(removeRole(FILE, role)).folders as object;
      expect(Object.keys(folders)).not.toContain(role);
      expect(Object.keys(folders)).toHaveLength(2);
    }
    expect(removeRole('{"folders": { "areas": "A" }}', "areas")).toBe('{"folders": {}}');
  });

  it("put a removed role back where it was, with its unknown keys", () => {
    for (const role of ["recipes", "areas", "2024"]) {
      expect(restoreRole(removeRole(FILE, role), FILE, role)).toBe(FILE);
    }
    const only = '{"folders": {"areas": "A"}}';
    expect(restoreRole(removeRole(only, "areas"), only, "areas")).toBe(only);
    expect(JSON.parse(restoreRole("{}", only, "areas"))).toEqual({ folders: { areas: "A" } });
  });

  it("leave a draft that has the role again or is no JSON", () => {
    const again = setRoleFolder(removeRole(FILE, "areas"), "areas", "New");
    expect(restoreRole(again, FILE, "areas")).toBe(again);
    expect(restoreRole("{", FILE, "areas")).toBe("{");
  });

  it("drop a standard entry that holds nothing, and no other", () => {
    expect(dropEmptyRole('{"folders": {"areas": ""}}', "areas")).toBe('{"folders": {}}');
    const kept = '{"folders": {"areas": {"path": "", "color": "red"}}}';
    expect(dropEmptyRole(kept, "areas")).toBe(kept);
    const own = '{"folders": {"recipes": ""}}';
    expect(dropEmptyRole(own, "recipes")).toBe(own);
  });

  it("refuse a role name that is taken or has other characters", () => {
    expect(roleNameFault(FILE, "areas")).toBe("taken");
    expect(roleNameFault(FILE, "recipes")).toBe("taken");
    expect(roleNameFault(FILE, "a.b")).toBe("invalid");
    expect(roleNameFault(FILE, "")).toBe("invalid");
    expect(roleNameFault(FILE, "Rezepte")).toBeNull();
  });
});

describe("single fields", () => {
  const text = `{
  "language": "de",
  "daily": { "format": "YYYY", "later": 1 },
  "templates": { "folder": "T" }
}
`;

  it("are read, empty where the file has none", () => {
    expect(readFields(text)).toMatchObject({
      language: "de",
      "daily.format": "YYYY",
      "templates.folder": "T",
      "daily.folder": "",
    });
  });

  it("replace only their value, and add key and section when missing", () => {
    expect(setField(text, "language", "en")).toBe(text.replace('"de"', '"en"'));
    expect(setField(text, "daily.format", "DD")).toBe(text.replace('"YYYY"', '"DD"'));
    expect(JSON.parse(setField(text, "newNotes.folder", "N")).newNotes).toEqual({ folder: "N" });
    expect(JSON.parse(setField(text, "daily.folder", "J")).daily).toEqual({
      format: "YYYY",
      later: 1,
      folder: "J",
    });
    expect(JSON.parse(setField("{}", "language", "fr"))).toEqual({ language: "fr" });
    expect(setField(text, "daily.folder", "")).toBe(text);
    expect(setField("{", "language", "fr")).toBe("{");
  });

  it("remove their key when emptied, keeping unknown keys of the section", () => {
    expect(JSON.parse(setField(text, "language", ""))).not.toHaveProperty("language");
    expect(JSON.parse(setField(text, "daily.format", "")).daily).toEqual({ later: 1 });
    expect(JSON.parse(setField(text, "templates.folder", ""))).not.toHaveProperty("templates");
  });
});

describe("weekly and monthly notes", () => {
  const text = `{
  "weekly": { "format": "gggg-[W]ww", "later": 1 },
  "monthly": { "template": "Templates/Month.md" }
}
`;

  it("are read, empty where the file has none", () => {
    expect(readFields(text)).toMatchObject({
      "weekly.format": "gggg-[W]ww",
      "weekly.folder": "",
      "weekly.template": "",
      "monthly.template": "Templates/Month.md",
      "monthly.format": "",
      "monthly.folder": "",
    });
  });

  it("write only their own key, and add key and section when missing", () => {
    expect(setField(text, "weekly.format", "GGGG-[W]WW")).toBe(
      text.replace('"gggg-[W]ww"', '"GGGG-[W]WW"'),
    );
    expect(JSON.parse(setField(text, "weekly.folder", "Wochen")).weekly).toEqual({
      format: "gggg-[W]ww",
      later: 1,
      folder: "Wochen",
    });
    expect(JSON.parse(setField("{}", "monthly.format", "YYYY-MM"))).toEqual({
      monthly: { format: "YYYY-MM" },
    });
  });

  it("show a fault of their path at their own field", () => {
    const faults = formFaults(
      '{"weekly": {"template": "../w.md"}, "monthly": {"folder": "../m"}}',
      [
        { path: "weekly.template", message: "outside" },
        { path: "monthly.folder", message: "outside too" },
      ],
      "",
      "",
    );
    expect(faults.fields).toEqual({
      "weekly.template": "outside",
      "monthly.folder": "outside too",
    });
    expect(faults.other).toEqual([]);
  });

  it("remove their key when emptied, and the section once it is empty", () => {
    expect(JSON.parse(setField(text, "weekly.format", "")).weekly).toEqual({ later: 1 });
    expect(JSON.parse(setField(text, "monthly.template", ""))).not.toHaveProperty("monthly");
  });
});

describe("file roles", () => {
  const text = `{
  "files": {
    "home": "Home.md",
    "moc": { "path": "Moc.md", "description": "Map", "color": "red" }
  },
  "language": "de"
}
`;

  it("are listed in the order of the file", () => {
    expect(readFiles(text)).toEqual([
      { role: "home", path: "Home.md", description: "" },
      { role: "moc", path: "Moc.md", description: "Map" },
    ]);
    expect(readFiles("{}")).toEqual([]);
  });

  it("get a file and a description; an emptied description removes its key", () => {
    expect(setFilePath(text, "home", "Start.md")).toBe(text.replace("Home.md", "Start.md"));
    expect(JSON.parse(setFileDescription(text, "home", "Start")).files.home).toEqual({
      path: "Home.md",
      description: "Start",
    });
    expect(JSON.parse(setFileDescription(text, "moc", "")).files.moc).toEqual({
      path: "Moc.md",
      color: "red",
    });
  });

  it("are added and removed; the last one takes the section with it", () => {
    expect(JSON.parse(addFile("{}", "home"))).toEqual({ files: { home: { path: "" } } });
    expect(fileNameFault(text, "home")).toBe("taken");
    expect(fileNameFault(text, "a b")).toBe("invalid");
    expect(addFile(text, "home")).toBe(text);
    const one = removeFile(text, "home");
    expect(Object.keys(JSON.parse(one).files)).toEqual(["moc"]);
    expect(JSON.parse(removeFile(one, "moc"))).toEqual({ language: "de" });
    expect(removeFile('{"files": {}}', "x")).toBe('{"files": {}}');
  });

  it("come back where they were", () => {
    for (const role of ["home", "moc"]) {
      expect(restoreFile(removeFile(text, role), text, role)).toBe(text);
    }
    const only = '{"files": {"home": "H.md"}, "language": "de"}';
    expect(restoreFile(removeFile(only, "home"), only, "home")).toBe(only);
  });
});

describe("formFaults", () => {
  it("puts the faults at their field", () => {
    const text =
      '{"language": 3, "folders": {"areas": 4, "mine": "M", "x": {"path": "X"}}, "files": {"a": "../a.md", "b": {"path": ""}}}';
    const faults = formFaults(
      text,
      [
        { path: "folders.mine", message: "one role per folder" },
        { path: "daily.folder", message: "outside" },
        { path: "files.a", message: "outside too" },
        { path: "files.b", message: "vault root" },
        { path: "links.folder", message: "elsewhere" },
      ],
      "needs one",
      "needs a file",
    );
    expect(faults.roles.get("mine")).toEqual({
      description: "needs one",
      folder: "one role per folder",
    });
    expect(faults.roles.get("x")).toEqual({ description: "needs one" });
    expect(faults.roles.get("areas")?.folder).toBeTruthy();
    expect(faults.fields.language).toBeTruthy();
    expect(faults.fields["daily.folder"]).toBe("outside");
    expect(faults.files.get("a")).toEqual({ file: "outside too" });
    expect(faults.files.get("b")).toEqual({ file: "needs a file" });
    expect(faults.other).toEqual(["links.folder: elsewhere"]);
  });
});
