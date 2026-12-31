import { describe, expect, it, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PwshWorker } from "../../helpers/pwsh-worker";

const root = path.resolve(__dirname, "../../..");
const dir = path.join(root, "skills/vault");
const script = path.join(dir, "vault-inbox/scripts/Get-VaultRoles.ps1");
const names = [
  "vault-inbox",
  "vault-clip",
  "vault-summarize",
  "vault-meeting",
  "vault-decision",
  "vault-weekly-review",
  "vault-recipe",
  "vault-pdf",
];
const read = (n: string) => fs.readFileSync(path.join(dir, n, "SKILL.md"), "utf-8");

describe("vault skills (#924)", () => {
  it("every skill has argument-hint and EXAMPLES.md with calls of its own name, not linked from SKILL.md (#1125)", () => {
    for (const n of [...names, "vault-setup", "vault-profile"]) {
      const s = read(n);
      expect(s, `${n}: SKILL.md needs argument-hint in its frontmatter`).toMatch(
        /^argument-hint: .+$/m,
      );
      expect(s, `${n}: SKILL.md does not mention EXAMPLES.md`).not.toContain("EXAMPLES");
      const f = path.join(dir, n, "EXAMPLES.md");
      expect(fs.existsSync(f), `${n} lacks EXAMPLES.md`).toBe(true);
      const e = fs.readFileSync(f, "utf-8");
      const sections = e.split(/^## /m).slice(1);
      expect(sections.length, `${n}: EXAMPLES.md needs at least two examples`).toBeGreaterThanOrEqual(
        2,
      );
      for (const sec of sections) {
        const blocks = [...sec.matchAll(/```\n([\s\S]*?)\n```/g)];
        expect(blocks.length, `${n}: one call in a code block per example`).toBe(1);
        const call = blocks[0][1];
        expect(call === `/${n}` || call.startsWith(`/${n} `), `${n}: ${call}`).toBe(true);
      }
    }
  });

  it("are all in the group, named like their folder, within 100 lines", () => {
    expect(
      fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(),
    ).toEqual([...names, "vault-setup", "vault-profile"].sort());
    for (const n of names) {
      const s = read(n);
      expect(s).toMatch(new RegExp(`^---\\nname: ${n}\\n`));
      expect(s.trimEnd().split("\n").length).toBeLessThanOrEqual(100);
    }
  });

  it("use no fixed folder name", () => {
    for (const n of names) {
      expect(read(n)).not.toMatch(
        /Inbox\/|Resources\/Clippings\/|Projects\/|Areas\/|Journal\/|Templates\//,
      );
    }
  });

  it("the eval of a teacher inbox files a curriculum and leaves pupil work in the inbox (#1076)", () => {
    const ev = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../../../evals/vault-inbox/teacher-inbox.json"), "utf-8"),
    );
    expect(ev.expected.proposal.map((p: { target: string }) => p.target).join("\n")).toMatch(
      /curricula[\s\S]*stays in the inbox/,
    );
  });

  it("vault-pdf has no script: nixe export writes the PDF (#1008)", () => {
    expect(fs.existsSync(path.join(dir, "vault-pdf/scripts"))).toBe(false);
  });
});

describe("Get-VaultRoles.ps1", () => {
  let worker: PwshWorker;
  let tmp: string;
  const mk = (name: string, cfg?: unknown, extra: Record<string, string> = {}) => {
    const v = path.join(tmp, name);
    fs.mkdirSync(v, { recursive: true });
    if (cfg) {
      fs.mkdirSync(path.join(v, ".nixe"));
      fs.writeFileSync(path.join(v, ".nixe/config.json"), JSON.stringify(cfg));
    }
    for (const [f, c] of Object.entries(extra)) {
      fs.mkdirSync(path.dirname(path.join(v, f)), { recursive: true });
      fs.writeFileSync(path.join(v, f), c);
    }
    return v;
  };
  const roles = async (v: string) => {
    const r = await worker.run(["-Vault", v], { cwd: tmp });
    expect(r.status).toBe(0);
    return JSON.parse(r.stdout);
  };

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-roles-"));
    worker = new PwshWorker(script);
  });
  afterAll(async () => {
    worker.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("uses the English defaults without folders", async () => {
    const j = await roles(mk("en", undefined, { "Inbox/a.md": "x" }));
    expect(j.language).toBe("en");
    expect(j.folders.inbox).toMatchObject({ path: "Inbox", exists: true, own: false });
    expect(j.folders.exams.path).toBe("Exams");
    expect(j.folders.teaching.path).toBe("Teaching");
    expect(j.folders.assessments.path).toBe("Assessments");
    expect(j.folders.curricula.path).toBe("Curricula");
    expect(j.folders.classes.path).toBe("Classes");
    expect(j.files["teacher-profile"]).toBe("Teacher.md");
    expect(j.folders.clippings.path).toBe("Resources/Clippings");
    expect(j.folders.recipes).toBeUndefined();
    expect(j.templates).toEqual({ folder: "Templates", source: "role" });
  });

  it("resolves a German vault: renamed roles, own role, language, template folder", async () => {
    const j = await roles(
      mk(
        "de",
        {
          language: "de",
          folders: {
            inbox: "Posteingang",
            exams: "Prüfungen",
            recipes: { path: "Areas/Kochen/Rezepte", description: "Rezepte" },
          },
          templates: { folder: "Vorlagen" },
        },
        { "Posteingang/a.md": "x" },
      ),
    );
    expect(j.language).toBe("de");
    expect(j.folders.inbox).toMatchObject({ path: "Posteingang", exists: true });
    expect(j.folders.exams.path).toBe("Prüfungen");
    expect(j.folders.journal.path).toBe("Journal");
    expect(j.folders.recipes).toMatchObject({
      path: "Areas/Kochen/Rezepte",
      description: "Rezepte",
      own: true,
      exists: false,
    });
    expect(j.templates).toEqual({ folder: "Vorlagen", source: ".nixe/config.json" });
  });

  it("falls back to .obsidian/templates.json", async () => {
    const j = await roles(
      mk("obs", { language: "de" }, { ".obsidian/templates.json": '{"folder":"Vorlagen"}' }),
    );
    expect(j.templates).toEqual({ folder: "Vorlagen", source: ".obsidian/templates.json" });
  });
});
