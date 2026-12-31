# Product skills: `vault`, `school`, `teach`

Read before changing a skill of `skills/vault/`, `skills/school/` or `skills/teach/`. What a skill does is in its `SKILL.md` and its scripts; this file holds what they do not say.

## Design

- Every skill finds folders only through the roles of `.nixe/config.json`: `vault-inbox/scripts/Get-VaultRoles.ps1` prints the roles, `language` and the template folder as JSON. Skills install separately, so there is no shared module: a skill names the script and the references of another one by `../<name>/…`.
- `school-summary` owns the reference that the `school` skills read (`references/school-vault.md`), `teach-summary` that of the `teach` skills (`references/teach-vault.md`); the `teach` group is decided in [ADR 0018](../adr/0018-the-teach-group-and-the-teacher-vault.md). The profile files and templates of both are in the manifests of the profiles `school` and `teacher` ([vault-profiles.md](../vault-profiles.md)), which `nixe vault setup` applies.
- `vault-setup` leaves folders, `.nixe/config.json`, templates, the profile file and the rules to `nixe vault setup`. Its core block `assets/core/CLAUDE-core.md` is a copy of `src-tauri/profiles/_core/AGENTS-core.md`, which the app compiles; a test fails when the two differ (#1145).
- `vault-setup update` edits no lock entry by hand: `npx skills add <source B> --skill <name> -y` on a skill installed from source A replaces it and rewrites its entry of `skills-lock.json` (checked with `npx skills` 1.10).
- `vault-profile` writes an own [vault profile](../vault-profiles.md#own-profiles) and never writes into a vault, so it reads no roles.
- `vault-pdf` has no script and no browser: `nixe export` writes the PDF. Nixe takes only folder paths for `--exclude`, so the skill builds that list from the roles.

## Arguments and examples

Every skill has an `argument-hint` in the frontmatter of `SKILL.md` and an `EXAMPLES.md` for people in its folder (#1125); the Skills view shows both ([vault-skills.md](../vault-skills.md)).

## Probing Nixe

A vault skill that needs a minimum Nixe probes it in two steps that never start the app (GravionLabs/nixe#1143). A Nixe that does not know the first argument as a subcommand opens its window (an argument may be a path), so `nixe vault --help` or `nixe version` as the first call would do that on an old Nixe.

1. `nixe export --help`: every Nixe since 1.16 knows `export`, refuses `--help` as a usage error and prints the usage (exit 2), no window. Usage without the line `nixe version`: the Nixe is older than 1.26.0; stop with a message naming the minimum, write nothing.
2. `nixe version` (1.26.0 and newer), compared with the minimum of the skill.

`vault-setup` needs 1.26.0 (`nixe vault setup`, `nixe version`) and has the probe as the function `Test-Nixe` of its script. `vault-profile` needs 1.28.0 (own profiles, `--dry-run`) and has the same probe in its script. `vault-pdf` keeps its `export --help` probe for 1.16. `setup` also reads `nixe vault profiles --json` from stdout only, checks its exit code and refuses a profile name that starts with `-` (`--help`).

## Permissions of a vault

The skills fetch pages and convert images. A vault allows these tools in its `.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "WebFetch",
      "WebSearch",
      "Bash(uvx trafilatura *)",
      "Bash(grep *)",
      "Bash(rg *)",
      "Bash(find *)",
      "Bash(ls *)",
      "Bash(heif-convert *)",
      "Bash(magick *)",
      "Bash(pdftoppm *)"
    ]
  }
}
```

| Entry                              | Used by                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `WebFetch`, `WebSearch`            | `vault-clip`, `vault-summarize`, `vault-recipe` (fallback to read a page)      |
| `Bash(uvx trafilatura *)`          | `vault-clip`, `vault-recipe`: page text as Markdown                            |
| `Bash(grep *)`, `rg`, `find`, `ls` | duplicate and related-note search in every skill                               |
| `Bash(heif-convert *)`, `magick`   | `vault-inbox`, `vault-recipe`: HEIC to JPG; `vault-inbox`: resize large photos |
| `Bash(pdftoppm *)`                 | `vault-inbox`: one JPEG per page of a scanned PDF                              |

The skills run without them, but each use asks for a permission.

## Install and tests

The groups live in `skills/vault/`, `skills/school/` and `skills/teach/` and install with `npx skills add GravionLabs/nixe --skill <name> -y`, or through `/vault-setup <profile>`; `vault-setup` records `GravionLabs/nixe` as the source in `skills-lock.json`. The tests are `test/skills/<group>/` (run by `pnpm test`, helpers in `test/helpers/`; they need `pwsh`). The trigger evals of all three groups are in `evals/` (`evals/README.md`).
