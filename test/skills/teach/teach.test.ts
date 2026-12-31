import { describe, expect, it, beforeAll, afterAll } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PwshWorker } from '../../helpers/pwsh-worker';
import { manifestOf, profileAsset, profileConfig } from '../../helpers/profile-config';

const root = path.resolve(__dirname, '../../..');
const dir = path.join(root, 'skills/teach');
const rolesScript = path.join(root, 'skills/vault/vault-inbox/scripts/Get-VaultRoles.ps1');
const names = ['teach-summary', 'teach-unit', 'teach-lesson', 'teach-worksheet', 'teach-exam'];
const roles = ['teaching', 'sources', 'assessments', 'curricula', 'classes', 'templates'];
const read = (n: string) => fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf-8');
const asset = (lang: string, f: string) => profileAsset('teacher', lang, f);

describe('teach skills (#1074, #1077, #1078, #1079, #1080)', () => {
  it("every skill has argument-hint and EXAMPLES.md with calls of its own name, not linked from SKILL.md (#1642)", () => {
    for (const n of names) {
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

  it('are all in the group, named like their folder, within 100 lines', () => {
    expect(
      fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(),
    ).toEqual([...names].sort());
    for (const n of names) {
      const s = read(n);
      expect(s).toMatch(new RegExp(`^---\\nname: ${n}\\n`));
      expect(s.trimEnd().split('\n').length).toBeLessThanOrEqual(100);
    }
  });

  it('name no fixed folder', () => {
    for (const n of names) {
      expect(read(n)).not.toMatch(
        /Inbox\/|Unterricht|Teaching\/|Quellen|Sources\/|Vorlagen|Templates\/|Lehrpläne|Curricula\//,
      );
    }
  });

  it('has no profile assets of its own: the profile teacher of Nixe holds them', () => {
    expect(fs.existsSync(path.join(dir, 'teach-summary/assets'))).toBe(false);
    const m = manifestOf('teacher');
    const folders: Record<string, string[]> = {};
    for (const lang of ['en', 'de']) {
      folders[lang] = Object.keys(profileConfig('teacher', lang).folders).sort();
      expect(folders[lang]).toEqual([...roles].sort());
      expect(m.files!['teacher-profile']!.name[lang]).toBe(lang === 'en' ? 'Teacher.md' : 'Lehrkraft.md');
      expect(asset(lang, 'Profile.md')).toMatch(/^---\ntype: teacher-profile/);
      for (const t of ['Lesson', 'Worksheet', 'Test'])
        expect(asset(lang, `templates/${t}.md`)).toMatch(new RegExp(`^---\\ntype: ${t.toLowerCase()}\\n`));
    }
    expect(folders.en).toEqual(folders.de);
    expect(profileConfig('teacher', 'en').folders.teaching).toBe('Teaching');
    expect(profileConfig('teacher', 'de').folders.teaching).toBe('Unterricht');
  });
});

describe('teacher vaults resolved through the roles', () => {
  let worker: PwshWorker;
  let tmp: string;
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-vault-'));
    worker = new PwshWorker(rolesScript);
  });
  afterAll(() => {
    worker.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it.each([
    ['en', 'Teaching', 'Teacher.md', 'Assessments'],
    ['de', 'Unterricht', 'Lehrkraft.md', 'Leistungsnachweise'],
  ])('%s: roles and teacher profile file', async (lang, teaching, profile, assessments) => {
    const v = path.join(tmp, lang);
    fs.mkdirSync(path.join(v, '.nixe'), { recursive: true });
    fs.writeFileSync(
      path.join(v, '.nixe/config.json'),
      JSON.stringify(profileConfig('teacher', lang)),
    );
    fs.mkdirSync(path.join(v, teaching), { recursive: true });
    const r = await worker.run(['-Vault', v], { cwd: tmp });
    expect(r.status).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.language).toBe(lang);
    expect(j.folders.teaching).toMatchObject({ path: teaching, exists: true });
    expect(j.folders.assessments.path).toBe(assessments);
    expect(j.files['teacher-profile']).toBe(profile);
  });
});
