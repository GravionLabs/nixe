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
const ref = fs.readFileSync(path.join(dir, 'teach-summary/references/teach-vault.md'), 'utf-8');
const asset = (lang: string, f: string) => profileAsset('teacher', lang, f);

describe('teach skills (#1074, #1077, #1078, #1079, #1080)', () => {
  it("every skill has argument-hint and EXAMPLES.md with calls of its own name, not linked from SKILL.md (#1642)", () => {
    for (const n of names) {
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

  it('resolve folders through the roles, read the profile and name no fixed folder', () => {
    for (const n of names) {
      const s = read(n);
      expect(s).toContain('Get-VaultRoles.ps1');
      expect(s).toContain('teach-vault.md');
      expect(s).toContain('`language`');
      expect(s).not.toMatch(
        /Inbox\/|Unterricht|Teaching\/|Quellen|Sources\/|Vorlagen|Templates\/|Lehrpläne|Curricula\//,
      );
    }
  });

  it('the reference holds roles, profile fields, file names and the note rules', () => {
    for (const r of roles) expect(ref).toContain(`\`${r}\``);
    for (const d of ['Teaching', 'Sources', 'Assessments', 'Curricula', 'Classes', 'Templates'])
      expect(ref).toContain(`\`${d}\``);
    for (const d of [
      'Unterricht',
      'Quellen',
      'Leistungsnachweise',
      'Lehrpläne',
      'Lerngruppen',
      'Vorlagen',
    ])
      expect(ref).toContain(`\`${d}\``);
    expect(ref).toContain('<teaching>/<Subject>/<Year>/<Unit>/');
    for (const k of [
      'files.teacher-profile',
      'Teacher.md',
      'Lehrkraft.md',
      'state',
      'school_type',
      'lessons per week',
      'textbook',
    ])
      expect(ref).toContain(k);
    expect(ref).toContain('<Unit> - Analysis.md');
    expect(ref).toContain('<Einheit> – Sachanalyse.md');
    for (const k of ['type', 'subject', 'year', 'unit', 'created', 'sources', 'curriculum'])
      expect(ref).toContain(`\`${k}\``);
    expect(ref).toContain('No pupil names, grades or diagnoses');
    expect(ref).toContain('group only');
    expect(ref).toContain('cited (book, page), not reproduced');
    expect(ref).toContain('two notes');
    expect(ref).toContain('Never delete or overwrite');
    expect(ref).toContain('Addition (not from the sources)');
  });

  it('teach-unit lists lessons with goal and source, handles a missing curriculum and the profile', () => {
    const s = read('teach-unit');
    expect(s).toContain('| No | Topic | Goal | Material (book, page) | Homework |');
    expect(s).toContain('no curriculum note');
    expect(s).toContain('school-internal plan wins');
    expect(s).toContain('../teach-summary/references/teach-vault.md');
    expect(s).toContain('Write the unit plan');
    expect(s).toMatch(/two or three concrete variants/);
    expect(s).toMatch(/second time[\s\S]*profile/);
    expect(s).toContain('teach-lesson');
    expect(ref).toContain('<Unit> - Unit plan.md');
  });

  it('teach-lesson has a timed course, board, exercises, waits for the choice and logs the class', () => {
    const s = read('teach-lesson');
    expect(s).toContain('| Time | Phase | Teacher | Pupils | Social form | Material |');
    for (const h of ['## Goal', '## Board', '## Exercises', '## Levels', '## Before and after'])
      expect(s).toContain(h);
    expect(s).toContain('add up to the lesson length of the profile');
    expect(s).toMatch(/two or three concrete variants/);
    expect(s).toContain('Write the note only after the teacher chose');
    expect(s).toMatch(/second time[\s\S]*profile[\s\S]*Say what was saved/);
    expect(s).toMatch(/log of that class in `classes`/);
    expect(s).toContain('`Lesson.md`');
    expect(ref).toContain('<Unit> - Lesson <n>.md');
  });

  it('teach-worksheet keeps solutions apart, levels, operators and recomputes', () => {
    const s = read('teach-worksheet');
    expect(s).toContain('`Worksheet.md`');
    expect(s).toContain('../teach-summary/references/teach-vault.md');
    expect(s).toContain('Get-VaultRoles.ps1');
    expect(s).toContain('one worksheet per level');
    expect(s).toMatch(/A worksheet never holds a solution/);
    expect(s).toMatch(/starts with an operator/);
    expect(s).toMatch(/Recompute every solution/);
    expect(s).toContain('Write the notes only after the teacher chose');
    expect(s).toMatch(/second time[\s\S]*profile[\s\S]*Say what was saved/);
    expect(s).toContain('`… 2`');
    expect(s).toContain('`school-exercises`');
    expect(s).not.toMatch(/\b(Teaching|Unterricht)\//);
    expect(ref).toContain('<Unit> - Worksheet <n> - Solution.md');
  });

  it('teach-exam writes test, marking scheme and grade scale apart, with variants', () => {
    const s = read('teach-exam');
    expect(s).toContain('`Test.md`');
    expect(s).toContain('../teach-summary/references/teach-vault.md');
    expect(s).toContain('Get-VaultRoles.ps1');
    expect(s).toContain('`assessments`');
    expect(s).toMatch(/three notes/);
    expect(s).toMatch(/no solution/);
    expect(s).toMatch(/add up to the total/);
    expect(s).toMatch(/time estimate/);
    expect(s).toMatch(/Recompute every solution/);
    expect(s).toContain('version B');
    expect(s).toMatch(/own marking scheme/);
    expect(s).toContain('`status: draft`');
    expect(s).toMatch(/remote must be private/);
    expect(s).toContain('`school-exam`');
    expect(s).not.toMatch(/\b(Teaching|Unterricht)\//);
    expect(ref).toContain('- Test - Grade scale.md');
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
      expect(asset(lang, 'AGENTS.md')).toContain('/teach-summary');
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
