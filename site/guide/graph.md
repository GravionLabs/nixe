# Graph and mind map

See how your notes hang together. The graph draws every note as a dot and every link as a line. A mind map shows one topic as a tree you can read from left to right and keep as a note.

<Screenshot src="graph-dark.png" light="graph-light.png" alt="The Graph tab: the header with Filters, the switch Local graph and the choice 2D or 3D, the button Fit, and the notes of the demo vault as named dots with lines between the ones that link to each other" caption="The graph of the demo vault." />

## Open the graph

Open **Graph** in the activity bar, or run **Show graph**. The graph opens as a tab; there is only one.

| To | In 2D | In 3D |
|---|---|---|
| Move the picture | Drag | Drag with the right mouse button |
| Turn it | | Drag |
| Zoom | Mouse wheel | Mouse wheel |
| See everything again | **Fit** | **Fit** |

Choose **2D** or **3D** at the right of the header. Nixe keeps your choice for the next time.

<Screenshot src="graph-3d-dark.png" light="graph-3d-light.png" alt="The graph of the demo vault in 3D: the notes as lit spheres in the colors of their folders, the open note Home with a ring, the notes without links small and pale at the edge" caption="The same graph in 3D." />

Attachments are diamonds, links to notes that do not exist yet are hollow. A bigger dot has more links, and the best linked notes keep their names even when you zoom out; zoom in to see the names of the others. Point at a dot to see it glow, its neighbors and their links stand out with their names, and, with `Ctrl/Cmd` held, a preview of the note. A click opens the note in a new tab; the graph stays.

Right-click a dot for **Open**, **Open in new tab** and **Mind map from here**.

<Screenshot src="graph-hover-dark.png" light="graph-hover-light.png" alt="The pointer on the dot Nixe: the dot glows, its links to Helix, Home and the daily note are drawn in the accent color, and a preview of the note Nixe with its text, a table and a callout floats beside it" caption="Pointing at a dot, with `Ctrl/Cmd` held." />

## Show only what you need

<Screenshot src="graph-filters-dark.png" light="graph-filters-light.png" alt="The Graph tab with the filters open: search, folder, tag, the switches for orphans, attachments and unresolved links, and Color by" caption="The filters of the graph." />

Press **Filters**, the button with the funnel at the left of the header. It is filled while the filters are open. When filters differ from the defaults, the button shows how many are active, such as **2**, also while the filters are closed, so a hidden folder is not forgotten.

The filters are:

| Filter | Shows | At first |
|---|---|---|
| **Search** | The notes that match. It works as in [Search](./search) | Empty |
| **Folder** | What is in this folder | All |
| **Hide folders** | Leaves out one or more folders and their sub folders, for example daily notes or an archive. It wins over **Folder**. **Reset** empties it | None |
| **Tag** | The notes with this tag. `project` also finds `project/kitchen` | All |
| **Orphans** | Notes without a link. In a vault of more than 500 notes they start hidden | On, or off above 500 notes |
| **Min. links** | Only notes with at least this many links to other shown notes (0, 1, 2, 3, 5 or 10). Raise it to keep the hubs of a large vault | 0 |
| **Attachments** | Pictures, PDFs and other files your notes link to | Off |
| **Unresolved links** | Links to notes that do not exist yet | Off |
| **Color by** | **None**, **Folder**, **Tag** or **Root** | **Root** in a workspace with several folders, else **Folder** |

The filters combine. **Reset** takes them back. The legend at the lower left says which color stands for what. Up to eight groups get a color of their own; the others share one, named **Other**. Notes of one color also gather in the graph, so the folders (or tags) form islands; **None** turns that off.

For example, to see one project with what it links to:

```text
Search:   path:Projects/Kitchen/
Color by: Tag
```

Nixe remembers the filters, **Color by**, **Local graph** and **Depth** for each vault: the next time you open the graph, also after a restart, they are as you left them. The search text is not kept, and filters for folders or tags that no longer exist are dropped. **Reset** returns to the defaults.

## Groups

A large vault draws thousands of dots, and the colors of its folders mix into one ball. Turn on **Groups** in the header: every folder becomes one dot with its name, a bigger one the more notes it has. With **Color by** set to **Tag** each tag is one dot, with **Root** each folder of a workspace; with **None** the graph groups by folder. A line joins two groups when any of their notes link to each other. Notes without a folder (or tag) stay dots of their own.

- Turn on **Auto** next to **Groups** to let the zoom decide: zoomed out, every group is one dot; zoom in and the groups in view open by themselves, zoom out again and they close. Pan to the groups you want and they open too. **Fit** shows the graph as it is then.
- Click a group to open it: its notes take its place, the other groups stay closed.
- Click the name of an open group to close it again, or press **Collapse all**.
- The filters apply first: a group counts only the notes they show.

The local graph always shows single notes.

## The local graph

Turn on **Local graph** in the header, or run **Show local graph**. The graph then shows only the note you have open and the notes it links to or that link to it. A ring marks your note, in the local graph and in the whole graph.

Choose how far it goes with the depth: **Depth 1** shows the direct neighbors, up to **Depth 5**.

<Screenshot src="graph-local-dark.png" light="graph-local-light.png" alt="The local graph of the note Nixe at Depth 2: Nixe with a ring, its neighbors Helix, Home and Ideas and the daily note, colored by folder, with the legend Projects and Daily" caption="The local graph of the note Nixe, Depth 2." />

Put the graph beside your note: when you open another note, the local graph follows it.

## Mind map

<Screenshot src="mind-map-dark.png" light="mind-map-light.png" alt="The mind map of the note Nixe: the note in the middle and the notes it links to on branches, with the depth choice and Save as note in the header" caption="The mind map of a note." />

A mind map starts with a topic on the left and grows to the right: the headings of a note, the notes it links to and the notes that link to it.

Make one:

| From | How |
|---|---|
| The open note | Run **Create mind map of this note** |
| A note in the file tree | Right-click it, **Create mind map** |
| A dot in the graph | Right-click it, **Mind map from here** |
| A search | Search, then press **Create mind map of this search** in the Search view. For a tag, search `tag:#name` |

The mind map opens as a tab.

- Choose how many levels of notes it shows with the depth (**Depth 1** to **Depth 4**).
- Click the mark at the end of a branch to fold or unfold it.
- Click a note to open it in a new tab; click a heading to open the note there.

From the keyboard: `↑` and `↓` move, `→` unfolds, `←` folds, `Space` folds or unfolds, `Enter` opens.

A large tree is cut, and the tab says so. Lower the depth or start from a smaller topic.

## Keep a mind map as a note

Press **Save as note**, or run **Save mind map as note**. Nixe writes a new note, for example *Nixe mind map*, into your folder for new notes and opens it:

````markdown
```mermaid
mindmap
  n0["Nixe"]
    n1["Helix"]
    n2["Ideas"]
    n3["Home"]
```

## Notes

- [[Helix]]
- [[Ideas]]
- [[Home]]
````

The diagram shows the tree as it was. The list below it links each note, so the links follow when you rename a note. The note does not change when the mind map does; save again for a new one.

## Good to know

- The graph and mind maps are only in the desktop app, not on the iPhone or Android.
- The choice of 2D or 3D and the filters are saved; the tab itself and the positions of the notes are gone after a restart.
- With the keyboard, open notes with the quick switcher (`Ctrl/Cmd+O`); the graph needs a mouse.
- The preview on pointing follows **Settings → Editor → Link preview**: always, or only with `Ctrl/Cmd` held.

## When something goes wrong

| What you see | What to do |
|---|---|
| "Indexing the vault…" | Wait a moment: Nixe is reading your notes |
| Nothing is left after filtering | Press **Reset** |
| "The search failed" | Check the search, then **Retry** |
| The local graph asks you to open a note | Open a note in the other pane, or click one in the file tree |
