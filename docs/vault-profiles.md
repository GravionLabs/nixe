# Vault profiles: the built-in manifests

The built-in profiles `para`, `school` and `teacher` are data in `src-tauri/profiles/`, in the
format of [ADR 0019](adr/0019-vault-profiles-a-manifest-that-the-core-applies.md). The engine of the
core loads and applies them: [backend/vault-profiles.md](backend/vault-profiles.md) (#1086).

```text
src-tauri/profiles/
  _core/AGENTS-core.md          the core block of the rules file
  <id>/profile.json             the manifest
  <id>/assets/<en|de>/          AGENTS.md (the profile section), the profile file, templates/
schemas/vault-profile.schema.json
schemas/fixtures/vault-profile/invalid/   manifests the schema must refuse
```

- The schema is the definition of the format. A manifest has English names always; `de` is optional
  per text, but a built-in profile has every name in both languages.
- Rules for combining profiles are data: `below`, `belowIfPresent` (school's `subjects` and
  teacher's `teaching` go below `areas` when the vault has it).
- No key and no asset text names an agent or a harness; the rules file is `AGENTS.md`.

## Tests

`test/skills/vault/vault-profiles.test.ts` (run by `pnpm test`):

- each manifest validates against the schema; each invalid fixture is refused with the path of the fault;
- English and German cover the same roles, files and templates, and every asset exists;
- until `vault-setup` calls `nixe` (#1087) the old assets of the script (`folders.json`,
  `CLAUDE-*.md`, `profiles.json`, templates) stay in use, and the test keeps them equal to the
  manifests: roles, folder names, file roles, templates, skills, and the rule texts by content. It
  fails when a folder name changes on one side only. Remove the old assets and this comparison with #1087.
