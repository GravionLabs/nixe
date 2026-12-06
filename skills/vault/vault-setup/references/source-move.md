# Moving a vault from GravionLabs/skills to GravionLabs/nixe

Finding (`npx skills` 1.10, project install, checked with two local sources holding a skill of the same name): `npx skills add <source B> --skill foo -y` on a skill installed from source A **replaces** it. It neither refuses nor duplicates: `.claude/skills/foo/` holds the files of B and the entry `foo` of `skills-lock.json` has the source and hash of B.

So `vault-setup update` needs no lock edit by hand. For each lock entry of a skill of `assets/skills.json` with the source `GravionLabs/skills` it runs `npx skills add GravionLabs/nixe --skill <name> -y` and reads the lock again: an entry that no longer names the old source is `moved`, any other is `not moved` and stays installed. One call per skill, so a skill the new source lacks fails alone. Entries of other sources and other skills are not touched. The step is idempotent: with no old entry it does nothing and prints nothing.

## Committed copies of the old template skills (GravionLabs/nixe#1132)

A vault made from an old template repository has its skills as committed copies in `.claude/skills/<name>/` (or `.agents/skills/`), with no entry in `skills-lock.json` (and often no `vault-setup`). The source move above does not see them, so a vault would end with `inbox` beside `vault-inbox`.

`update` finds a copy by the `name:` of its `SKILL.md` in the fixed map `assets/legacy-copies.json` (old name → skill of `GravionLabs/nixe`) and by the missing lock entry. Never touched: a directory with another name, a skill with a lock entry.

The script has no prompt of its own: it lists `copy <old> → <new>` and, without `-Yes`, changes nothing, so a run without an answer (Nixe, a script) removes nothing. The agent asks once; on yes it runs `update -Yes`. Per copy: `npx skills add GravionLabs/nixe --skill <new> -y` (one call each); when the call exits 0 and the lock names `<new>`, the old directory is removed (not when its folder name is the new skill's name, e.g. `vault-pdf`, whose install replaces the copy, or `vault-inbox/` with `name: inbox`: that is the folder the install wrote), else the copy stays and `not replaced` is reported. Afterwards the new skills are in the lock, so a second `update` finds nothing. 

Guard (GravionLabs/nixe#1144): a copy is removed only when the vault is a Git repository (`git rev-parse`) and `git status --porcelain -- <dir>` of the copy is empty (committed, no edit, no extra file). Any other copy stays, the new skill is installed beside it, and the summary says `kept: not committed` (also in the list line); the question must not claim Git has it. A removal that fails (a file held open) is reported as `not removed: <reason>` for that copy; the other copies and the rest of `update` (`skills check/update`, core block) still run. No commit: a removed copy stays in the Git history of the vault.
