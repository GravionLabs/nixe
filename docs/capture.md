# Capture from anywhere

A global shortcut opens a small always-on-top window, also when Nixe has no window open. The
text goes to today's daily note or becomes a new note in the inbox folder.

## Settings

Settings, page **Capture** (group Vault; keys in `settings.json`):

| Key | Meaning |
|---|---|
| `captureShortcut` | Global shortcut as a Tauri accelerator, for example `CommandOrControl+Shift+Space`. Empty (the default) turns capture off. |
| `captureTarget` | `daily` (default): appended to today's daily note. `inbox`: a new note per capture. |
| `captureInbox` | Vault-relative inbox folder. Empty: the new-note folder of the vault, else `Inbox`. |
| `captureTemplate` | Vault-relative template note of a new inbox note. `{{content}}` marks the text; without it the text follows the template. `{{title}}`, `{{date}}` and `{{time}}` work too. A template that is a link out of the vault is refused. |

The daily note is found like `nixe daily` does: `.nixe/config.json` (`daily`) first, the daily
notes keys of the app settings for what it leaves out. A missing daily note is created from its
template. An inbox note is named `YYYY-MM-DD HHmmss.md` (` 2`, ` 3`… when it exists).

The vault is the folder the app had open last (`lastFolder`).

## Window

- **Enter** saves, **Escape** discards, **Shift+Enter** adds a line.
- **`[[`** lists note names; arrow keys choose, Enter or Tab completes.
- **Ctrl/Cmd+Shift+V** inserts the clipboard. A URL becomes `[title](url)` when the page title
  can be fetched within two seconds, else the bare URL stays.

- **Alt+Enter** saves a URL as a link note. When the text is one URL (`http` or `https`, nothing
  else), the window shows "Alt+Enter: save as link"; Enter still saves the text as above. The
  note is made like `nixe clip` makes it (see [links.md](links.md)); the archive that
  `links.archive` asks for follows in the background ([archive queue](links.md#archive-queue-app)). A URL that a link note holds already shows "already saved" with the
  path of that note. A page that cannot be fetched still becomes a link note with the URL as
  title, and the window says so. The window closes after the save, a moment later when it has
  something to say. An error (no vault, a note that cannot be written) stays in the window with
  the text.

The window is a second webview of the same frontend (`index.html#capture`). It is created hidden
when the shortcut is registered, so the shortcut only shows it; closing it hides it again.

## Running without a window

With a shortcut set, a tray icon (New capture, Open Nixe, Quit) keeps Nixe running when the main
window closes, so the shortcut keeps working. Quit it from the tray menu. Without a shortcut Nixe
quits with its last window as before.

## Photos from the phone

The command *Photo to inbox* (`photo-to-inbox`, in a vault: the palette, a shortcut of the user's own,
and the drawer of the phone layout) opens the system picker; on iOS it
offers the camera and the photo library, and several photos can be picked at once. On Android a sheet
asks first: *Take photo* opens the camera for one photo, *Choose photos* the picker, for several
([android.md](android.md#photo-to-inbox)). Each photo is
written into the folder of the role `inbox`, else into `Inbox/` (created when missing), as
`Photo YYYYMMDDHHmmss.jpg` in local time (numbered when the name is taken); the name the picker
gives is not used. While `inbox.convert` is on, also in the `Inbox/` fallback, it is shrunk to a
JPEG of at most 2000 px on the longest side ([inbox conversion](backend/README.md#inbox-conversion-attachmentsrs));
a small photo stays as it is. A photo that cannot be converted (HEIC has no decoder here) is kept
unshrunk under the same `.jpg` name, and a message names it with the reason. A toast says how many
photos arrived. A picked file whose type is no image (also an empty one) is not saved, and an error
message names it.

The file tree always shows the inbox folder (also empty, or with images only) and lists its images
(`jpg`, `jpeg`, `png`, `gif`, `webp`, `heic`); images of other folders, sub folders of the inbox
included, stay out of the tree. A tap on an image opens it in an image tab
([frontend](frontend/README.md#inbox-images-and-the-image-tab)). A hidden-file pattern of the user that
matches the folder name or an image name still applies.

On iOS the command *Scan document* (`scan-to-inbox`, in a vault: the palette and the *Inbox* group of the
drawer of the phone layout; #1399) opens the document camera of iOS, which finds the edges of a page and
straightens it. Each scanned page goes into the inbox like a photo, as `Scan YYYYMMDDHHmmss – Seite 01.jpg`
(`Page` outside a German vault, as for a scanned PDF): handed over losslessly and converted once
([ios.md](ios.md#document-scanner)). A toast says how many pages arrived; a cancel writes nothing and
says nothing, a failure is shown and writes nothing.

Code: `attachments::save_to_inbox` (command `save_to_inbox`), `document_scanner` (command
`scan_document`), `PhotoInboxComponent` (the file input, the Android sheet and the scan, always in the
app) and `PhotoInboxService` (what the commands call).

## Shared text and images

The mobile app has no capture window, but its share queue
([format](links.md#share-from-ios)) saves into the same inbox:

- A `text` entry is always a new inbox note, also with `captureTarget` `daily`. `captureInbox`
  and `captureTemplate` apply as above. The note is named after the time it was shared (else
  now), and a `subject` that differs from the text is its first line.
- An `image` entry goes the way of a photo: the role `inbox`, else `Inbox/`, converted while
  `inbox.convert` is on. It does not use `captureInbox`.

Without an open vault the entries wait, and the start page says *N shared items wait: open or
clone a vault, they go into its inbox.* After they are saved, a message says *N shared items saved
to the inbox* ([details](links.md#share-from-ios)).

## Saving and sync

The text is written with the atomic write of the editor (temporary file, then rename), confined
to the vault root. A running window sees the change through its file watcher. The next
auto-sync of a running Nixe window commits and pushes it; with the main window closed nothing
syncs until Nixe is opened again.

An invalid shortcut is reported in a toast and leaves capture off.
