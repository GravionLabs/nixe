# Vault configuration the vault skills read

`.nixe/config.json` in the vault root (GravionLabs/nixe, ADR "vault configuration in .nixe"):

```json
{
  "language": "de",
  "folders": {
    "inbox": "Posteingang",
    "recipes": { "path": "Areas/Kochen/Rezepte", "description": "Recipes of dishes" }
  },
  "files": { "school-profile": "Profile.md" },
  "templates": { "folder": "Vorlagen" }
}
```

- **Profiles combine.** One vault can hold PARA and school: one `language`, and `subjects` below `areas`. With the teacher profile `teaching` goes below `areas`.
- **Own roles.** Any other key (`recipes`, `exams`, …). The `description` says what belongs in the folder. A folder without a role is never a target unless the user asks for it. A role whose folder is missing is reported, not removed.
- **Language.** `language` (BCP 47, default `en`) is the language of the notes you write. A note's `lang` frontmatter wins. Frontmatter keys stay English, note titles are never translated.
- **Templates.** A template is a hint: when none exists, use the structure in the skill. Never rely on an Obsidian-only feature (core plugins, Templater syntax): plain Markdown and `[[wikilinks]]` only.
- **Permissions.** The skills fetch pages (`WebFetch`, `uvx trafilatura`) and convert images (`heif-convert`, `magick`, `pdftoppm`). They run without an allow entry in the vault's `.claude/settings.json`, but each use then asks for a permission.
