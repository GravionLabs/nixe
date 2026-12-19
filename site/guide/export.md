# Export, print and publish

Give a note to someone who does not use Nixe: as a web page, as a PDF or on paper. Or turn a whole folder into a small website with links, backlinks and a search.

<Screenshot src="settings-export-dark.png" light="settings-export-light.png" alt="The settings page Export and print with the switches Page break before top-level headings and Dark look and the page size A4" caption="The settings of export and print." />

## Export one note

Open the note, then run one of these commands:

| Command | Does |
|---|---|
| **Export as HTML** | Asks where to save, then writes one web page. Pictures, diagrams and math are inside the file, so you can send it on its own |
| **Export as PDF** | Opens the print dialog. Choose to save as PDF there |
| **Print** (`Ctrl/Cmd+Alt+P`) | Opens the same print dialog, for paper |

What the page contains:

- the text with its tables, callouts, code, diagrams and math,
- the notes and headings you embed with `![[…]]`,
- links to web pages; links to other notes become plain text.

The properties of the note and comments (`%%…%%`) are left out. A [base](./bases) is not exported; the page says to look at it in Nixe.

## Settings for PDF and print

Under **Settings → Editor → Export and print**:

| Setting | Does | At first |
|---|---|---|
| **Page break before top-level headings** | Each `# Heading` starts a new page | On |
| **Dark look** | Prints with the dark colors | Off |
| **Page size** | A3, A4, A5, Letter or Legal | A4 |

A long timeline diagram that would be too small to read on the page is printed from top to bottom instead. To choose yourself, put one of these lines into the diagram:

```mermaid
timeline
    %% nixe: vertical
    2002 : LinkedIn
    2004 : Facebook
```

`%% nixe: horizontal` keeps it as it is.

## Publish a folder as a website

1. Run **Export folder as site**.
2. Choose the folder to publish, for example your vault or `Projects/`.
3. Choose the folder to write the site into.

Every note becomes a page. Links between notes work, and every page has the list of all pages, its backlinks and a search box. A note named `index.md` at the top is the home page.

The site needs no server: open its `index.html` in a browser, or put it on [GitHub Pages](https://pages.github.com).

Export into the same folder again to update the site. Pages of notes you deleted, renamed or hid since the last export are removed; other files you put into the folder yourself stay.

To keep a note out, give it this property:

```markdown
---
publish: false
---
```

Comments (`%%…%%`) never reach the site, also those over several lines. Mermaid diagrams and math stay as text on the site; embedded notes become links.

A note that is not saved as UTF-8 is left out, and so is the second of two notes that would get the same page, such as `Note.md` and `Note.markdown`. The terminal names each one in a warning.

## From the terminal

The `nixe` command does the same without opening a window. Run it in the folder of your vault:

```bash
nixe export "Ideas" --format html                     # Ideas.html in this folder
nixe export "Ideas" --format pdf --out ~/Ideas.pdf    # a PDF, without a dialog
nixe export "Ideas" --format pdf --dark --page-size Letter --out Ideas.pdf
nixe export Projects --format pdf --out ~/pdf         # one PDF per note of a folder
nixe export Projects --format pdf --out . --include "* - Summary.md"
nixe export . --site ~/site --exclude Private         # the vault as a website
```

- A note is named like a link: `Ideas` or `Projects/Ideas`.
- `--out .` writes each PDF next to its note.
- `--include` keeps only the notes whose file name matches; `--exclude` leaves a folder out.
- `--dark`, `--light` and `--page-size` override the settings.

On Linux, writing a PDF needs a screen; on a server, run it with `xvfb-run`.

## Let an agent make the PDFs

The skill `/vault-pdf` prints notes for you: one note, a folder, or the summaries of a school topic before an exam. See the [vault skills](./skills/vault).

```text
/vault-pdf Projects/Webshop --out ~/Documents/webshop-pdf
```

## Good to know

- The PDF is made by the browser engine of your system, so line and page breaks can differ a little between Windows, macOS and Linux.
- In the app, a PDF always goes through the print dialog. Only the terminal writes one directly.
- On Windows, a wide Mermaid flowchart exported from the terminal can come out too small. Export it from the app instead.
