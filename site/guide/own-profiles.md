# Your own vault profiles

A vault profile is the plan of a vault: its folders with their roles, templates, rules for agents and a welcome note. Nixe comes with PARA, School and Teacher. Make your own, and **New vault…** offers it next to them.

<Screenshot src="new-vault-dark.png" light="new-vault-light.png" alt="The dialog New vault with the types PARA, School and Teacher, the link Vault profiles… below them, and the list of folders and templates that will be created" caption="New vault lists your own profiles after the built-in ones; Vault profiles… manages them." />

There are three ways to get one:

| Way | Good for |
|---|---|
| [Save vault as profile…](#save-a-vault-as-a-profile) | You have a vault set up the way you like it |
| [Copy a built-in one](#copy-and-change-a-built-in-profile) | PARA, School or Teacher is close, but not quite |
| [Ask an agent with `/vault-profile`](#describe-it-to-an-agent) | You know what you want, but have no vault yet |

## Save a vault as a profile

1. Open the vault and run **Save vault as profile…**
2. Enter an **Id**, the name of its folder, such as `my-para`, and a **Name**, which **New vault…** shows.
3. Look at what it will hold: the **Folder roles**, the **File roles, each with an empty file**, the **Templates with their text** and the **Rules of the vault**.
4. **Save profile**.

Only what the list shows goes into the profile: no note, no attachment, no personal file. The rules are the text below the heading `## Vault-specific rules` in the `AGENTS.md` (or `CLAUDE.md`) of the vault. The profile comes in English and in the language of the vault.

A vault without any [folder role](./vault-config#give-a-folder-a-role) cannot be a profile; give its folders roles first.

## Manage your profiles

Run **Vault profiles…**, or click **Vault profiles…** below the types in **New vault…**. The list shows each profile with its name, its id and **built-in** or **own**.

| Button | For | Does |
|---|---|---|
| **Copy…** | A built-in profile | Makes an own profile from it, with a new id and name |
| **Edit…** | An own profile | Opens its plan in a tab |
| **Show in folder** | An own profile | Opens its folder, where the templates and rules are plain files |
| **Delete…** | An own profile | Moves it to the trash of your computer. Vaults made from it stay as they are |

A profile with a mistake is listed with what is wrong, and **New vault…** does not offer it until you fix it.

## Copy and change a built-in profile

1. In **Vault profiles…**, press **Copy…** beside, for example, PARA.
2. Give it an **Id** such as `my-para` (small letters, digits and hyphens) and a **Name**, then **Copy profile**.
3. Press **Edit…** beside the copy. Its plan, `profile.json`, opens in a tab.
4. Change it and save with `Ctrl/Cmd+S`. A mistake is marked at its place, and the file is not saved until it is fixed.
5. For the templates, the welcome note and the rules, press **Show in folder** and edit the Markdown files under `assets/`.

A plan, shortened. Each folder role has a name per language; a role of your own needs a description:

```json
{
  "schemaVersion": 1,
  "id": "music-school",
  "version": 1,
  "name": { "en": "Music school", "de": "Musikschule" },
  "description": { "en": "Pupils, pieces and concerts." },
  "languages": ["en", "de"],
  "roles": {
    "inbox": { "path": { "en": "Inbox", "de": "Posteingang" } },
    "templates": { "path": { "en": "Templates", "de": "Vorlagen" } },
    "pupils": {
      "path": { "en": "Pupils", "de": "Schüler" },
      "description": { "en": "One note per pupil: instrument, lesson time, progress." }
    }
  },
  "templates": [
    { "asset": "templates/Pupil.md", "name": { "en": "Pupil.md", "de": "Schüler.md" } }
  ],
  "skills": ["vault-setup", "vault-inbox"]
}
```

`templates` names files under `assets/en/` and `assets/de/`; every language needs each of them. `skills` are the [skills](./skills/) **New vault…** installs.

## Describe it to an agent

The skill `/vault-profile` writes a profile from a description. It asks about the purpose, the languages, the folders and the notes, shows you the plan and writes nothing before you agree. Then it checks the profile with Nixe. It never writes into a vault.

```bash
npx skills add GravionLabs/nixe --skill vault-profile -y
claude
```

```
/vault-profile a vault for a music school: pupils, pieces and concerts
```

It needs PowerShell 7 and the `nixe` [command](./command-line). See [the vault skills](./skills/vault#vault-profile).

## Try a profile

Before you create a vault from a new profile, look at what it would do. In a terminal:

```bash
nixe vault profiles                                    # is it listed?
nixe vault setup my-para --language en --vault ~/Test --dry-run
```

`--dry-run` lists every folder and file the profile would create and writes nothing. If the profile has a mistake, `nixe vault profiles` names it.

## Where your profiles live

Each own profile is a folder named by its id, on this computer:

| System | Folder |
|---|---|
| Linux | `~/.local/share/dev.nixe.app/profiles/` |
| macOS | `~/Library/Application Support/dev.nixe.app/profiles/` |
| Windows | `%APPDATA%\dev.nixe.app\profiles\` |

To give a profile to someone, send them its folder; they put it into the same place on their computer. The ids `para`, `school` and `teacher` belong to the built-in profiles.

## When something goes wrong

| What you see | What to do |
|---|---|
| "A built-in profile has this id." or "An own profile has this id already." | Choose another id |
| "Use lowercase letters a–z, digits and hyphens, starting with a letter." | For example `my-para`, not `My PARA` |
| "The vault changed. Check the list and save again." | Something changed the vault meanwhile. Look at the list and **Save profile** again |
| Your profile is missing in **New vault…** | It has a mistake. **Vault profiles…** or `nixe vault profiles` say which |
| There is no **Save vault as profile…** | Open a vault first. On the iPhone, profiles can only be listed |
