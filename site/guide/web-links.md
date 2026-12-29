# Saved web pages

Keep the web pages you want to read or find again in your vault. Each one is a note with the address, the text of the page and room for your own thoughts. The Links view shows them as a library with collections, tags and an inbox of what you have not read yet.

<Screenshot src="links-dashboard-dark.png" light="links-dashboard-light.png" alt="The Links view: on the left the button New Link, the search field, Dashboard, Links, Pinned, the collections Reading and Recipes and five tags; on the right the counts of links, collections, tags and pinned links and the cards of the recent links" caption="The dashboard of the Links view (demo vault)." />

## Open the Links view

Open **Links** in the activity bar, or press `Ctrl/Cmd+Alt+L` (**Show links**).

The column on the left leads to:

| Entry | Shows |
|---|---|
| **Dashboard** | The counts, your **Recent Links** and the newest links of each collection |
| **Links** | All links as cards or a table |
| **Pinned** | The links you pinned |
| **Collections** | Your folders of links, each with its color and number |
| **Tags** | The tags of your links, each with its number |

**Search for Links** finds links by title, address, description and tag while you type. Press `Enter` to search the whole vault, including the text of the pages.

## Save a link

The quickest way: copy the address in your browser, go to the Links view and press `Ctrl/Cmd+V`. The link lands in the collection you have open.

Or, with a collection and tags:

1. Press **New Link** (or run **New link**, `Ctrl/Cmd+Alt+N`).
2. **URL** is filled in when you have copied one.
3. Choose the **Collection**, add **Tags** (`Enter` after each) and, if you like, a **Description**.
4. Press **Save**.

Nixe fetches the page and writes the note. A new link is unread. If you saved the address before, Nixe opens that note and says "Already saved".

More ways to save a link:

| Where | How |
|---|---|
| Quick switcher | Paste an address into the quick switcher (`Ctrl/Cmd+O`). `Enter` runs **Save as link**; `Ctrl/Cmd+Enter` opens **New link** with it |
| Capture window | Paste an address and press `Alt+Enter` (see below) |
| Terminal | `nixe clip <address>` |
| iPhone and Android | **Share** in the browser or another app, then **Nixe**. The link is saved when Nixe opens |

### From anywhere on the desktop

The capture window opens with a shortcut, also when Nixe is in the background.

1. Choose a shortcut under **Settings → Vault → Capture → Global shortcut**, for example `Ctrl+Shift+Space`.
2. Press it in any app, paste the address and press `Alt+Enter`.

`Enter` would save the address as plain text instead, where **Save captures to** puts captures.

### From the terminal

```bash
nixe clip https://example.com/article
nixe clip https://example.com/article --tag reading --folder Links/Reading
nixe clip https://example.com/article --open    # and open the note
```

## Read and sort

<Screenshot src="links-selected-collection-dark.png" light="links-selected-collection-light.png" alt="The collection Recipes chosen in the Links view: the filter Unread, Read and All, the sort by Saved, Cards and Table, the line 1 read link hidden with Show all, and the card Lentil soup" caption="A collection shows its unread links first." />

The **Links** page is your inbox: it starts on **Unread**. Choose **Read** or **All** to see the others. **Sort** orders by **Saved**, **Title** or **Site**; **Cards** and **Table** change the layout.

- Click a link to open its note. `Ctrl/Cmd`+click opens the page in your browser.
- An unread link has a dot and a bold title; a pinned one has a pin.
- The **…** menu of a link has **Edit**, **Pin**, **Mark read**, **Move to collection**, **Open original**, **Copy URL**, **Archive again** and **Delete**.
- Drag a card onto a collection to move it there.
- Double-click a title (or press `F2`) to rename it.

Select a link with a click or the arrow keys, then use a key:

| Key | Does |
|---|---|
| `R` | Mark read or unread. On **Unread** the next link is selected, so you work through the inbox |
| `P` | Pin or unpin |
| `M` | Move to a collection |
| `E` | Edit title, address, description, tags and collection |
| `C` | Copy the address |
| `O` | Open the page in your browser |
| `Enter` | Open the note |
| `Delete` | Delete it. **Undo** in the message brings it back |
| `/` | Search for links |
| `N` | New link |

`Ctrl/Cmd`+click or `Shift`+click selects several links. A bar above the list then marks, pins, tags, moves or deletes all of them at once.

## Collections and tags

A collection is a folder in your links folder, for example `Links/Recipes/`. Press **+** beside **Collections** to make one, or choose **New collection…** while you save a link.

<Screenshot src="links-collection-menu-dark.png" light="links-collection-menu-light.png" alt="The menu of the collection Recipes with Rename, Move…, Color, New subcollection, Export as bookmarks… and Delete, and the submenu of colors with Orange ticked" caption="The menu of a collection." />

Right-click a collection, or use its **…** button:

| Entry | Does |
|---|---|
| **Rename** | Renames the folder. Links to its notes are updated |
| **Move…** | Puts it into another collection. You can also drag it |
| **Color** | **Default** or one of eight colors. The color shows on the cards |
| **New subcollection** | Makes a collection inside it |
| **Export as bookmarks…** | Writes its links as a bookmark file for your browser |
| **Delete** | An empty one goes to the trash. Otherwise Nixe asks, then moves its links one level up |

A tag has **Rename** and **Remove from all links**. Renaming a tag to one that exists joins both.

## The note of a link

Each link is a Markdown note you can read, edit and link to like any other:

```markdown
---
type: link
url: https://example.com/articles/vault-first
title: Example Article
tags:
  - reading
saved: 2026-11-20T09:30:00+01:00
status: unread
---

> A short article about keeping notes as plain files.

## Notes

What I want to remember.

## Archive

The text of the page.
```

Write your own thoughts under `## Notes`. Under `## Archive` is the reader text: the text of the page without ads and menus. The badge **Reader** on a card opens the note there.

## Highlight the reader text

<Screenshot src="link-highlight-menu-dark.png" light="link-highlight-menu-light.png" alt="The saved page Plain text lasts in the reading view, with one passage highlighted in yellow, a second one selected and a menu with Highlight and Highlight with comment" caption="Highlight a passage of a saved page." />

1. Open the link note in the reading view.
2. Select a passage under **Archive** and right-click it, or press `Ctrl/Cmd+Shift+H`.
3. Choose **Highlight** or **Highlight with comment**.

The note itself is not changed. Highlights work as in a book: run **Create note from highlights** to collect them in a note. See [Books, PDFs and highlights](./books-and-pdfs#highlight-a-passage).

## Copies of the page

A page can change or go offline. Nixe can keep a copy of it next to the note:

| Copy | What it is | Made by |
|---|---|---|
| `html` | The page as one file, with its pictures | The app and `nixe clip` |
| `screenshot` | A picture of the whole page | The app on macOS, Linux and Windows |
| `pdf` | The page as a PDF | The app on macOS, Linux and Windows |

Copies are off at first. To turn them on:

1. Run **Edit vault configuration…** and switch to **JSON**.
2. Add the copies you want:

   ```json
   { "links": { "archive": ["html", "screenshot"] } }
   ```

3. Save.

The note is ready at once; the copies follow in the background. A card shows a badge for each copy: **HTML**, **Screenshot**, **PDF**. Click one to open it in the app of your system. A link to a PDF or a picture always keeps the file itself, with the badge **PDF** or **Image**.

The copies are in a hidden folder `.archive/` beside the notes. Git does not sync it, because the files can be large, so they stay on the computer that made them. **Archive again** in the **…** menu makes them anew, for example for a link you saved on another computer.

## Bring bookmarks in or out

From your browser or another reading app:

```bash
nixe import-links bookmarks.html
nixe import-links pocket.csv --fetch    # also fetch the text of each page
```

Nixe reads the bookmark file of Chrome, Firefox, Edge and Safari, and the exports of Pocket, Raindrop, Linkwarden, Wallabag and Omnivore. Folders become collections. A link you have already is skipped.

To take them out, run **Export links as bookmarks…** and import the file into your browser.

## When something goes wrong

| What you see | What to do |
|---|---|
| The title of the note is the address | The page could not be fetched (offline, or it refused). The link is saved anyway; run **Archive again** later |
| A badge is struck through | That copy could not be made. Its tooltip says why |
| A badge has a spinner | The copy is still being made |
| A click on a badge says the file is missing | The copy was made on another computer. Run **Archive again** |
| The page has no reader text | The page builds its text with scripts. The desktop app tries again from the shown page (up to 5 MB); otherwise open the original |
