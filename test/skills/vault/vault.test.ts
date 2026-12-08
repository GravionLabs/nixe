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
      expect(s).toMatch(/^argument-hint: .+$/m);
      expect(s).not.toContain("EXAMPLES");
      const f = path.join(dir, n, "EXAMPLES.md");
      expect(fs.existsSync(f), `${n} lacks EXAMPLES.md`).toBe(true);
      const e = fs.readFileSync(f, "utf-8");
      const sections = e.split(/^## /m).slice(1);
      expect(sections.length).toBeGreaterThanOrEqual(2);
      for (const sec of sections) {
        const blocks = [...sec.matchAll(/```\n([\s\S]*?)\n```/g)];
        expect(blocks.length).toBe(1);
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

  it("resolve folders through the roles and use no fixed folder name", () => {
    for (const n of names) {
      const s = read(n);
      expect(s).toContain("Get-VaultRoles.ps1");
      expect(s).not.toMatch(
        /Inbox\/|Resources\/Clippings\/|Projects\/|Areas\/|Journal\/|Templates\//,
      );
      expect(s).toContain("`language`");
    }
  });

  it("vault-clip keeps clippings verbatim: own page text, image links, gap check (#1295)", () => {
    const s = read("vault-clip");
    expect(s).toContain("uvx trafilatura --markdown --with-metadata --images -u");
    expect(s).toContain("one request per page");
    expect(s).toContain("Never build a clipping from a fetch tool that answers through a model");
    expect(s).toContain("**Check for gaps**");
  });

  it("vault-inbox files into own roles by description and never into a folder without a role", () => {
    const s = read("vault-inbox");
    expect(s).toContain("description");
    expect(s).toContain("fits no role stays in the inbox");
    expect(s).toContain("File only into a folder that has a role");
  });

  it("vault-inbox proposes first and writes nothing before the approval (#999)", () => {
    const s = read("vault-inbox");
    const at = ["## Review", "## Propose", "## Approve", "## Import"].map((h) => s.indexOf(h));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(s).toMatch(
      /nothing in the vault is created, changed, moved or deleted before the approval/,
    );
    expect(s).toMatch(/\| Files \| What it is \| Target .*\| Note type \| Uncertain points \|/);
    expect(s).toContain('"1–3 ok, 4 to Mathe"');
    expect(s).toContain("A row that is not approved stays in the inbox");
    expect(s).toMatch(/PARA targets .* school targets .* side by side/);
  });

  it("vault-inbox converts, moves once and empties the inbox (#999)", () => {
    const s = read("vault-inbox");
    expect(s).toMatch(/larger than 2000 px or a HEIC .*quality 80, at most 2000 px/);
    expect(s).toMatch(/one JPEG per page at about 150 dpi/);
    expect(s).toMatch(/PDF with real \(selectable\) text stays/);
    expect(s).toContain("pdftoppm -jpeg -jpegopt quality=80 -r 150");
    expect(s).toContain("never re-encoded again");
    expect(s).toContain("Git must store each file only once");
    expect(s).toContain("after a full import the inbox is empty");
    expect(s).not.toContain("never delete them");
  });

  it("vault-inbox proposes units and curricula in a teacher vault (#1076)", () => {
    const s = read("vault-inbox");
    expect(s).toContain("files.teacher-profile");
    expect(s).toContain("../teach-summary/references/teach-vault.md");
    expect(s).toContain("<teaching>/<Subject>/<Year>/<Unit>/<sources>/");
    expect(s).toContain("`curricula`");
    expect(s).toContain("`school_year`");
    expect(s).toMatch(/Teacher targets, PARA targets and school targets are proposed side by side/);
    expect(s).toMatch(/pupil work .* or a class list is not transcribed/);
    const ev = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../../../evals/vault-inbox/teacher-inbox.json"), "utf-8"),
    );
    expect(ev.expected.proposal.map((p: { target: string }) => p.target).join("\n")).toMatch(
      /curricula[\s\S]*stays in the inbox/,
    );
  });

  it("vault-pdf exports with nixe alone and names the minimum version (#1008)", () => {
    const s = read("vault-pdf");
    expect(s).toContain("nixe export <note> --format pdf --out <file>");
    expect(s).toMatch(
      /nixe export \$folder --format pdf --out <dir> --include '<glob>' .*@excludes/,
    );
    for (const r of ["inbox", "templates", "attachments", "sources"])
      expect(s).toContain(`$roles.${r}.path`);
    expect(s).toContain("Nixe 1.16.0 or newer");
    expect(s).toContain("update to 1.16.0");
    expect(s).not.toMatch(/Export-VaultPdf|Chrom|PDF_BROWSER/);
    expect(fs.existsSync(path.join(dir, "vault-pdf/scripts"))).toBe(false);
  });

  it("vault-pdf prints a teacher vault in two sets by the teach-vault names (#1081)", () => {
    const s = read("vault-pdf");
    expect(s).toContain("teach/teach-summary/references/teach-vault.md");
    expect(s).toContain("For pupils");
    expect(s).toContain("For the teacher");
    expect(s).toContain("Erwartungshorizont");
    expect(s).toContain("\"for pupils\" and \"for the teacher\"");
    expect(s).toContain("'* - Summary.md'");
    expect(s.split("\n").length).toBeLessThanOrEqual(100);
  });

  it("vault-recipe uses the role recipes and points to vault-setup when missing", () => {
    const s = read("vault-recipe");
    expect(s).toContain("`recipes`");
    expect(s).toContain("/vault-setup role recipes");
    expect(s).not.toContain("Kochen");
  });

  it("document the permissions of the vault settings", () => {
    const doc = fs.readFileSync(path.join(dir, "vault-inbox/references/vault-config.md"), "utf-8");
    for (const k of [
      "uvx trafilatura",
      "heif-convert",
      "magick",
      "Bash(pdftoppm *)",
      "WebFetch",
      ".obsidian/templates.json",
    ])
      expect(doc).toContain(k);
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
