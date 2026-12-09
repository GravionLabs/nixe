# Books, PDFs and highlights

Read EPUB books and PDF files in a tab of Nixe, next to your notes. Mark the passages that matter, add a comment, and collect them in a note.

<Screenshot src="epub-reader-dark.png" light="epub-reader-light.png" alt="A book open in a tab: the table of contents with Chapter 1 and Chapter 2 on the left, the text of Chapter 1 on the right, and below it the chapter name and 50 % read" caption="A book in the reader (demo vault)." />

## Open a book or a PDF

Put the file into your vault, then open it like a note:

- click it in the file tree,
- click a link to it in a note,
- or, for a PDF, find it with the quick switcher (`Ctrl/Cmd+O`).

Links to books and PDFs look like links to notes:

```markdown
[[Emma.epub]]
[The paper](Papers/Study.pdf)
[[Books:Novels/Emma.epub]]
```

A link to a book on the web, such as `https://example.com/book.epub`, opens in the reader too. Nixe downloads it once and opens the copy the next time.

The tab shows the title of the book, or the file name of the PDF. Nixe opens each file in one tab only; a second click goes back to it.

## Read a book

| To | Do this |
|---|---|
| Turn the page | `→`, `Page Down` or `Space`. Back: `←`, `Page Up` or `Shift+Space`. Or click the left or right edge |
| Jump to a chapter | Click it in the table of contents |
| Show or hide the table of contents | The button at the left of the header, or run **Toggle table of contents of the book** |
| Make the table of contents wider | Drag its edge |
| Read page by page or as one long page | **Paged** or **Scrolled** at the right of the header |
| Change the text size | `Ctrl/Cmd+=` and `Ctrl/Cmd+-`, as for notes |

The line below the book shows the chapter and how much of the book you have read. The book takes the colors of your theme, also in the dark one.

## Read a PDF

<Screenshot src="pdf-reader-dark.png" light="pdf-reader-light.png" alt="The PDF doc.pdf in a tab: the header with the page field 1 / 2, the zoom at 107 % and the button Fit width, and the first page with the words sample PDF highlighted" caption="A PDF with one highlight (demo vault)." />

| To | Do this |
|---|---|
| Go to the next or previous page | **Next page** and **Previous page**, or `→` and `←`, `Page Down` and `Page Up` |
| Go to the first or last page | `Home`, `End` |
| Go to a page | Type its number into the page field and press `Enter` |
| Zoom | **Zoom in** and **Zoom out**, `Ctrl/Cmd+=` and `Ctrl/Cmd+-`, or `Ctrl/Cmd` and the mouse wheel |
| Fit the page to the width again | **Fit width**, or `Ctrl/Cmd+0` |
| Find a word | `Ctrl/Cmd+F`. `Enter` goes to the next hit, **Aa** matches the case |
| See the chapters | Run **Toggle outline panel** (`Ctrl/Cmd+Shift+L`). A click on a chapter goes there |

A link in the PDF to another page jumps there; a link to a web page opens in your browser. Forms and scripts in a PDF do nothing.

## Where you stopped

Nixe remembers where you stopped in every book and PDF and opens it there next time. The place is saved in the vault, so with [Git sync](./git-sync) you go on reading on your other computer.

## Highlight a passage

<Screenshot src="epub-highlight-menu-dark.png" light="epub-highlight-menu-light.png" alt="A book with the words Chapter 1 selected and a menu with Highlight and Highlight with comment" caption="Right-click a selection to highlight it." />

1. Select the passage with the mouse.
2. Press `Ctrl/Cmd+Shift+H`, or right-click it and choose **Highlight**.
3. To add a thought of your own, choose **Highlight with comment** instead and write it.

The passage turns yellow. The book or PDF itself is never changed.

To change a highlight, click it (or right-click it). The menu shows its comment, **Edit comment** and **Remove highlight**. After a removal, **Undo** brings it back.

All of this is also in the **Highlights** button in the header of the book or PDF, and in the command palette while a book or PDF is open:

| Command | Does |
|---|---|
| **Highlight selection** (`Ctrl/Cmd+Shift+H`) | Highlights the selected text |
| **Highlight selection with comment** | Asks for a comment first |
| **Edit highlight comment** | Changes the comment of the highlight you selected |
| **Remove highlight** | Removes the highlight you selected |
| **Create note from highlights** | Collects all highlights in a note (see below) |

The same works in the reader text of a [saved web page](./web-links#highlight-the-reader-text).

## Collect your highlights in a note

Run **Create note from highlights**, or choose it at the end of the **Highlights** menu. Nixe writes a note named after the book, for example *Emma highlights*, in your folder for new notes, and opens it. Each highlight is there as a quote with a link back to its place and your comment:

```markdown
---
type: highlights
highlights_of: "Books:Novels/Emma.epub"
---

<!-- nixe:highlights:start -->

> Emma Woodhouse, handsome, clever, and rich

[Open passage](../Novels/Emma.epub#highlight=20261202T101500Z-0a1b2c)

Sounds like the start of trouble.

<!-- nixe:highlights:end -->
```

Run it again after you highlighted more: Nixe updates the part between the two `nixe:highlights` lines and leaves the rest of the note alone. Write your own thoughts above or below them.

**Open passage** opens the book or PDF right at the highlight. You can copy such a link into any other note.

## Find a highlight

[Search](./search) finds the text of your highlights and of their comments. A hit shows the name of the book or PDF; click it to open the book at that passage.

## Where highlights are kept

Each highlight is a small Markdown file in the folder `.nixe/highlights/` of your vault. It goes along with Git sync, so your highlights are on all your computers. Two computers that each add a highlight never get a conflict.

## Good to know

- Highlights work in books and PDFs inside your vault or a folder of your workspace. A book that Nixe downloaded from the web can be read but not highlighted.
- A book with a fixed layout, like a picture book, cannot be highlighted.
- In a PDF, a highlight stays on one page. A scanned page has no text and cannot be highlighted.
- A PDF protected by a password cannot be opened.

## When something goes wrong

| What you see | What to do |
|---|---|
| "Select a passage of the book first" (or "of the PDF") | Select some text, then highlight |
| "A selection across pages cannot be highlighted" | Highlight the part on each page separately |
| "This page has no text layer (a scan)" | The page is a picture. Highlights need text |
| "The selection is in no highlight" | Select text that is part of the highlight you want to change |
| On macOS or Linux, a click or right-click in a book shows no menu | Use the **Highlights** button in the header or `Ctrl/Cmd+Shift+H` |
