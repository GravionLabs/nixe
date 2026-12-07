import "@angular/compiler";
import { describe, expect, it } from "vitest";

import {
  addRole,
  dropEmptyRole,
  formFaults,
  readRoles,
  removeRole,
  restoreRole,
  roleNameFault,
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

describe("formFaults", () => {
  it("puts the faults at their field", () => {
    const text = '{"language": 3, "folders": {"areas": 4, "mine": "M", "x": {"path": "X"}}}';
    const faults = formFaults(
      text,
      [
        { path: "folders.mine", message: "one role per folder" },
        { path: "daily.folder", message: "outside" },
      ],
      "needs one",
    );
    expect(faults.roles.get("mine")).toEqual({
      description: "needs one",
      folder: "one role per folder",
    });
    expect(faults.roles.get("x")).toEqual({ description: "needs one" });
    expect(faults.roles.get("areas")?.folder).toBeTruthy();
    expect(faults.other).toHaveLength(2);
  });
});
