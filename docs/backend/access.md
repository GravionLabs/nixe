# File access

The core decides what the webview may touch (GHSA-rp85-wvxh-r8x6). A script in the main window
(a plugin, an injection) reaches only what the user chose; it cannot widen that by writing
settings, workspace files or recent lists. The code is `src-tauri/src/access.rs`; the native
questions are in `commands/access.rs`.

## What grants access

| Source | Grants |
|---|---|
| A native open or save dialog, a drop on the window | The folder or file. Tauri records both in the asset scope, which the core observes (and nothing else reads). |
| Command line argument, second instance, file association | The file or folder |
| `request_folder_access` with `ask` | The folder, after a native question that names its canonical path |
| `nixe export` | The vault folder and the output files, for that run |
| iOS and Android | The documents, data and cache folders of the app |

`request_folder_access` never asks for a file system root, the home folder or a folder above it; only a
native dialog or a drop opens those. It asks only after an action of the user: a recent vault, a saved
workspace, *Allow access*. Folders that only the vault's `.nixe/workspace.json` names are listed as
locked, the workspace stays usable without them, and nothing is asked until the user says so.

The dialogs of the webview (`@tauri-apps/plugin-dialog`) still grant what the user picks in them: a
script can raise one, but only the user's click in the native picker chooses.

The grants are kept in `access.json` of the app data directory. No command writes that file, and
no vault operation moves or trashes it. When the file does not exist yet, the last folder, the
recent vaults and the terminal setting of `settings.json` are taken over once (never the file
system root, or a folder at or above the home folder).

## What a grant opens

- A folder: everything below it. A symlink that leads out of it is refused.
- A note (`.md`, `.markdown`, `.mdown`, `.mkd`, `.txt`): the note, and the documents (notes,
  images, PDF, EPUB, office and media files) below its folder, outside hidden folders
  (`.attachments` is allowed). For a page of an Azure DevOps wiki the folder is the top of the
  `.order` chain. A folder that is a file system root, the home folder or above it opens nothing
  beside the note: documents it links are refused.
- Any other file: only that file.
- A UNC path, also an NT name (`\??\…`), is refused without being looked at, unless it lies in a
  share that was chosen.

## What is confined

Reading (`read_text_file`, `list_dir`, `read_data_uri`, the index and search over roots, the roots
of `read_epub` and `read_pdf`), the vault root of the file operations, the watched note, exports
(an HTML file named in a save dialog or by `--out`), the site export, vault creation, cloning,
capture and the asset protocol. The app serves that protocol itself (`asset.rs`) with the same check
as a read, in place of Tauri's, whose scope canonicalizes a path before matching it (a sign-in to the
server of a network path) and serves hidden files.

The template of a daily note or an inbox note is read only when its file, with links resolved, lies in
the vault (`fileops::read_template`); else the command fails and creates no note.

Note HTML cannot name an asset address itself: the sanitizer drops it (`src/app/core/markdown/asset-refs.ts`),
and only the app writes the ones of a note's images.

A write of the core into a vault does not follow a linked folder out of it. Finishing a review also
reads no note through such a link.

The terminal is on only after `terminal_set_enabled` asked natively; `terminalEnabled` in the
settings file does not turn it on.

npx for the skills of a vault starts outside the vault, in a folder of the app data directory, so no
`node_modules/.bin` and no `.npmrc` of the vault decides what runs
([terminal.md](../frontend/terminal.md#update-vault-skills)).

Trusting a script of the vault (`script_trust`) asks natively too: a trusted script runs an agent
with the rights of the user.

## Opening with the system

The webview has no permission to open a path; `open_file` is the only way (GHSA-wx9j-gr79-wfmv).
The file must be readable. A known document opens at once. Anything else asks natively with the
full path, also SVG and HTML, which carry script, and macro formats, including the legacy `.doc`,
`.xls`, `.ppt` and `.rtf`. The archive files of a link note follow the same rule. Programs, scripts,
shortcuts, installers, folders (`.app` bundles) and, on Unix, executable files of an unknown type
are never opened. A link is judged by the target of its symlinks.
