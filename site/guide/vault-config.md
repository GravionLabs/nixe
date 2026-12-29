# Folder roles and vault configuration

Every vault has a small configuration: the language of its notes and which folder plays which role. Skills and agents read it to know where things belong, whatever your folders are called.

## What a folder role is

A folder role says what a folder is for. The role `inbox` might be the folder `Inbox` in one vault and `Posteingang` in another. A skill that sorts your inbox asks for the role, never for a name, so it works in both.

A folder can have one role. A folder without a role is no place an agent files notes into, unless you tell it to.

## Give a folder a role

1. Right-click the folder in the file tree and choose **Set folder role…**
2. Under **Role**, pick one of the list, for example `inbox`, or type a name of your own.
3. Under **Description**, say what belongs in the folder. A role of your own needs one, because that is what the agent reads.
4. **Save**.

Point at a folder to see its role. To take a role away, open the same dialog and choose **Remove folder role**.

## The roles Nixe knows

| Role | What belongs there | Used by |
|---|---|---|
| `inbox` | New notes and captures | New notes, capture, the inbox skill |
| `journal` | The daily, weekly and monthly notes | Daily notes, `nixe weekly`, `nixe monthly`, weekly review |
| `templates` | Note templates | Templates, every skill that writes a note |
| `attachments` | Images and files that notes embed. Not the inbox | Pasted and dropped files |
| `projects` | Notes of projects | The vault skills |
| `areas` | Notes of areas of responsibility | The vault skills |
| `resources` | Reference material | The vault skills |
| `archive` | Finished notes | The vault skills |
| `clippings` | Web pages clipped as notes | `/vault-clip` |
| `subjects` | Notes by school subject | The [school skills](./skills/school) |
| `sources` | Sources and literature | The school and [teaching skills](./skills/teach) |
| `exams` | Exams and their preparation | The school skills |
| `teaching` | Teaching units by subject and year | The [teaching skills](./skills/teach) |
| `assessments` | Class tests with marking scheme and grade scale | The teaching skills |
| `curricula` | Curricula | The teaching skills |
| `classes` | One folder per class | The teaching skills |
| `links` | The [link library](./web-links) | The Links view |

A role that is not set uses its English name: without a role `templates`, Nixe looks in `Templates`.

Roles of your own work too. The [vault skills](./skills/vault) file into them by their description: `/vault-recipe` wants a role `recipes`, and the inbox skill puts a note into any role whose description fits.

## Edit the whole configuration

<Screenshot src="vault-config-dark.png" light="vault-config-light.png" alt="The tab Vault configuration in the Form view: each folder role with a folder and a description, the switch between Form and JSON and the Save button" caption="Edit vault configuration… shows the roles as a form." />

Run the command **Edit vault configuration…**, or press that button under **Settings → Vault → Vault**. The configuration opens in a tab with two views; switch between them at the top.

**Form**

| Part | What you set |
|---|---|
| **Folder roles** | Every role with its **Folder** and **Description**. **Add role** adds one of your own; **Remove** takes one out, and the message offers **Undo** |
| **File roles** | Single files with a role, for example the profile note of the vault. **Add file role** adds one |
| **Language and notes** | **Language** of the notes (`en`, `de`, …), **Folder of new notes**, **Template folder** |
| **Daily notes** | **Folder of daily notes**, **Format of daily notes** such as `YYYY-MM-DD`, **Template of daily notes** |
| **Weekly notes** | **Folder of weekly notes**, **Format of weekly notes** such as `gggg-[W]ww` (the default; `GGGG-[W]WW` starts the week on Monday), **Template of weekly notes** |
| **Monthly notes** | **Folder of monthly notes**, **Format of monthly notes** such as `YYYY-MM` (the default), **Template of monthly notes** |

A folder or file field suggests what the vault has as you type.

**JSON** shows the file itself, for the parts the form leaves out. It completes the known keys as you type and marks a mistake at its place.

**Save** (`Ctrl/Cmd+S`) writes the file. A configuration with a mistake is not saved; the message names the line. If you give a role a folder that does not exist yet while its old folder does, Nixe offers to rename the folder.

## The file

The configuration is the file `.nixe/config.json` in the vault. It is part of the vault, so [Git sync](./git-sync) takes it to your other computers. A complete example:

```json
{
  "schemaVersion": 2,
  "language": "en",
  "folders": {
    "inbox": "Inbox",
    "journal": "Journal",
    "templates": "Templates",
    "attachments": "Attachments",
    "recipes": {
      "path": "Resources/Recipes",
      "description": "Recipes I cook, one note each"
    }
  },
  "newNotes": { "folder": "Inbox", "linkFormat": "shortest" },
  "attachments": { "folder": "./" },
  "daily": { "folder": "Journal", "format": "YYYY-MM-DD", "template": "Templates/Daily.md" },
  "inbox": { "convert": true },
  "links": { "archive": ["html"] }
}
```

| Key | Means |
|---|---|
| `language` | The language agents write your notes in. `lang` in the properties of a note wins. Not the language of the app |
| `folders` | The folder roles. A role is a folder name, or `path` and `description` |
| `files` | The file roles |
| `newNotes`, `templates`, `daily` | Folders and format; without them the roles `inbox`, `templates` and `journal` decide |
| `weekly`, `monthly` | `folder`, `format` and `template` of the notes of [`nixe weekly` and `nixe monthly`](./command-line). Without a folder the role `journal` decides; the names are like `2026-W10` and `2026-03`. The week starts on Sunday, in a German vault on Monday, and with `GGGG-[W]WW` as the format on Monday in every language |
| `newNotes` → `location` | `current` puts a new note into the folder of the note you are in; `folder` (the default) uses `newNotes.folder` or the role `inbox` |
| `newNotes` → `linkFormat` | How new links and the links a rename rewrites name their note: `shortest` (default), `relative` or `absolute` |
| `attachments` → `folder` | Where pasted and dropped files go: a folder, or `./` for the folder of the note and `./sub` for a subfolder of it. Wins over the role `attachments` |
| `inbox` → `convert` | Shrink photos and scans dropped into the inbox to small JPEGs. On unless set to `false`; also the switch **Shrink photos and scans in the inbox** |
| `links` → `archive` | What a saved web page keeps besides its text: `html`, `screenshot`, `pdf` |

Keys Nixe does not know stay in the file when it saves.

## Coming from Obsidian

When you open a folder that has `.obsidian/` but no `.nixe/config.json`, Nixe copies what it can use once: the folder of new notes (or that they go next to the current note), the link format, the attachment folder, the template folder, the daily notes, the weekly and monthly notes of the plugin Periodic Notes and the bookmarks. A message says what it imported. The new files show up in your next Git commit.

A `.nixe/config.json` from an older Nixe (`schemaVersion` 1) gets the link format, "next to the current note" and an attachment folder next to the note from `.obsidian/app.json` once, where it does not set them yet; then it says `schemaVersion: 2`.

After that Nixe reads these settings only from `.nixe/config.json`; a setting you change in Obsidian later does not reach Nixe. Nixe never writes into `.obsidian/`. See [Coming from Obsidian](./obsidian).

## Several folders in one window

A workspace shows more than one folder in the file tree, for example your notes and a team wiki.

1. Run **Add folder to workspace…**, or right-click the empty area of the file tree.
2. Pick the folder. It shows as a second root below your vault.
3. Run **Save workspace** and give it a name. From then on the command **Open workspace: *name*** opens it again.

The added folders are also stored in the vault, so opening the vault brings them back.

| To | Do this |
|---|---|
| Link to a note of another root | Put its root name in front: `[[Wiki:Onboarding]]` |
| Rename a root | Double-click the top root, or right-click a further one and choose **Rename root** |
| Take a folder out | Right-click its root and choose **Remove folder from workspace**. The folder stays |
| Search one root only | Type `root:Wiki` into the search |

Search and the quick switcher cover all roots. You write, rename and sync only in the first one; the others are for reading.

## Location variables

The same folder has another path on each computer: `D:\Cloud\Books` here, `/Users/ada/Books` there. Give it a name once per computer, and a workspace finds it everywhere.

<Screenshot src="settings-locations-dark.png" light="settings-locations-light.png" alt="The settings page Locations with the variable $Books for the folder /demo/Books, the buttons Edit and Remove, and the fields for a new name and folder with the button Add" caption="Settings → Vault → Locations (demo)." />

1. Open **Settings → Vault → Locations**.
2. Type a name such as `Books` and the full folder, then **Add**.
3. When you add a folder below it to a workspace, choose the form with `$Books` under **Store this folder as**.

`$Home`, `$Documents`, `$OneDrive` and `$iCloud` are built in. The names stay on this computer. When a workspace names a variable that has no value here, Nixe says so and offers **Set variable**; the other folders open as usual.

## When something goes wrong

| What you see | What to do |
|---|---|
| "An own role needs a description." | Say in a few words what belongs in the folder |
| "The role … is already set on …" | A role belongs to one folder. Take it off the other folder first |
| The settings mark a role as missing | Its folder was renamed or deleted. Set the role again, or restore the folder |
| "This file changed on disk while you were editing." | A sync or an agent changed it. **Reload** takes the new file; **Keep mine** saves yours over it |
| "Warning: import of .obsidian/ incomplete" | Nixe does not read `.obsidian/`, so what was not imported has its default. Set the missing parts in the form |
