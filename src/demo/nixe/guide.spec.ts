// @vitest-environment jsdom
// What the demo answers for the pictures of the guide (#1319).
import { afterEach, describe, expect, it } from "vitest";
import { NOTES, TIME, VAULT } from "./data";
import { createNixeDemo } from "./demo";
import { DemoGit } from "./git";
import { DEMO_PROFILES, previewProfiles } from "./profiles";
import { shellOutput } from "./shell";
import { DemoVault } from "./vault";

describe("the demo shell", () => {
  const vault = () => new DemoVault(VAULT, NOTES, Date.parse(TIME));

  it("lists the vault and its open tasks in the format of the commands", () => {
    expect(shellOutput("ls", vault())).toBe("Daily  Home.md  Ideas.md  Links  Projects\r\n");
    expect(shellOutput("nixe tasks", vault()).split("\r\n")[0]).toBe(
      "Ideas.md:3  [ ] A graph of the notes",
    );
  });

  it("runs nothing else", () => {
    expect(shellOutput(" ", vault())).toBe("");
    expect(shellOutput("rm -rf /", vault())).toContain("runs no commands");
  });
});

describe("the demo Git", () => {
  const git = () => new DemoGit(new DemoVault(VAULT, NOTES, Date.parse(TIME)), Date.parse(TIME));

  it("has the notes of HEAD and of the branch to review", () => {
    const g = git();
    const tip = g.reviewBranches("claude/")[0]!.tip;
    expect(g.noteVersion("Home.md", "HEAD")).toBe(NOTES["Home.md"]);
    expect(g.noteVersion("Home.md", tip)).toContain("things to try next");
    expect(g.noteVersion("Projects/Roadmap.md", tip)).toContain("# Roadmap");
    expect(() => g.noteVersion("Home.md", "nope")).toThrow("unknown revision");
  });
});

describe("the demo profiles", () => {
  it("are the built-in ones of the core", () => {
    expect(DEMO_PROFILES.map((p) => p.id)).toEqual(["para", "school", "teacher"]);
  });

  it("preview the folders and files in the language", () => {
    const paths = (id: string, language: string) =>
      previewProfiles([id], language)[0]!.paths.map((p) => p.path);
    expect(paths("para", "en")).toEqual(
      expect.arrayContaining(["Inbox/", "Resources/Clippings/", "Templates/Note.md", "Welcome.md"]),
    );
    expect(paths("school", "de")).toContain("Klausuren/");
    expect(paths("school", "de")).not.toContain("./");
    expect(() => previewProfiles(["nope"], "en")).toThrow("unknown profile");
  });
});

describe("window.__demoNotes", () => {
  afterEach(() => delete window.__demoNotes);

  it("adds files to the vault before the app starts", () => {
    window.__demoNotes = { "Books.base": "views: []\n" };
    expect(createNixeDemo().vault.read(`${VAULT}/Books.base`)).toBe("views: []\n");
  });
});
