# Moving a vault from GravionLabs/skills to GravionLabs/nixe

Finding (`npx skills` 1.10, project install, checked with two local sources holding a skill of the same name): `npx skills add <source B> --skill foo -y` on a skill installed from source A **replaces** it. It neither refuses nor duplicates: `.claude/skills/foo/` holds the files of B and the entry `foo` of `skills-lock.json` has the source and hash of B.

So `vault-setup update` needs no lock edit by hand. For each lock entry of a skill of `assets/profiles.json` with the source `GravionLabs/skills` it runs `npx skills add GravionLabs/nixe --skill <name> -y` and reads the lock again: an entry that no longer names the old source is `moved`, any other is `not moved` and stays installed. One call per skill, so a skill the new source lacks fails alone. Entries of other sources and other skills are not touched. The step is idempotent: with no old entry it does nothing and prints nothing.
