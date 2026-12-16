# Graph tab (`features/graph/`)

The notes of the vault and the links between them in 2D (#1227) or 3D (#1228). Desktop only. The command *Show graph*
and the entry *Graph* of the activity bar open it; there is one Graph tab, and a second call focuses it
in whichever pane it is. The tab is not restored after a restart.

![The Graph tab, light](../../site/public/screenshots/graph-light.png)

![The Graph tab, dark](../../site/public/screenshots/graph-dark.png)

## What it shows

- One circle per note and one line per link between two notes, over all folders of a workspace.
  Attachments and unresolved links show when the [filter panel](#filter-panel) says so. A circle grows
  with its number of shown links (`4 + 1.5 √links`); a note without links is smaller (`ORPHAN_RADIUS`) and keeps half its
  color over the background, so the linked notes stand out (#1348).
- A ring (`--nixe-graph-current`) with a soft glow marks the open note, in the whole graph and in the
  local one; the hovered node glows in `--nixe-graph-accent`.
- In 2D a node is a ring in its color around a fill of that color mixed toward the background (`FILL`);
  an attachment is a diamond, an unresolved link is hollow (its fill is the background). Above 1000
  nodes they are plain. In 3D the nodes are spheres lit from the camera (#1351).
- An edge is a 1.5 px line up to 2000 edges (`MANY_EDGES`, three.js `LineSegments2`); above it the 1 px
  lines of WebGL, which a software WebGL draws faster. Its source end takes half the group color of its
  note, its target end fades toward the background, so the direction shows (#1349).
- In 2D a drag pans and the wheel zooms around the pointer; in 3D a drag orbits, the right button pans
  and the wheel zooms. *Fit* shows everything (in 3D from the direction the camera looks), at most
  4 pixels per layout unit (`MAX_FIT_ZOOM`), so a small vault fills the view without a few notes being
  blown up. Until the first drag or wheel turn the picture follows the layout.
- Links pull toward 70 layout units and every two nodes push each other apart with -180
  (`LINK_DISTANCE`, `CHARGE` in `graph-layout-core.ts`); d3's defaults (30, -30) packed the circles so
  close that their names overlapped.
- When *Color by* is not *None*, the notes of a group with a color are pulled toward a center of that group
  (`GROUP_PULL`), so the groups form islands; notes without a group keep the pull to the origin. Changing
  *Color by* starts the layout again from the current positions and releases the held nodes (#1479, see
  [graph-layout.md](graph-layout.md)).
- A click on a node opens its note in a new tab; the Graph tab stays. A pointer that moved more than
  4 px is a drag (or an orbit) and opens nothing. In 3D, of the nodes under the pointer the one
  nearest to the camera opens.
- Pan, orbit, zoom, hovering, the menu and opening a node need a pointer; from the keyboard a note opens with the *Quick switcher*
  ([deviation](../STYLEGUIDE.md#deviations)).
- Instead of the graph: a placeholder while the index is built, a message for a vault without notes,
  *Retry* after a failed read and a message in a WebView without WebGL 2.

The graph is read again when the index changed. The layout only starts again when notes or links
changed; notes that were at rest keep their place. Positions and the camera are kept in memory while the
vault is open, so they survive a switch to another tab; nothing is saved.

## Local graph

The switch *Local graph* in the header, and the command *Show local graph* (which opens the Graph tab in
local mode, or switches the open one), show one note with its neighbors up to a depth of 1 to 5 links
(*Depth*, 1 by default). Links count in both directions, and every link between two shown nodes is drawn.

- The note is the last one that was active in either pane (`local-note.service.ts`), so the graph can stand
  next to it. The Graph tab, other views, empty tabs and files outside the vault leave it as it is.
- A ring marks it (`--nixe-graph-current`).
- The [filters](#filter-panel) apply after the neighborhood: a node they hide still counts as a step to
  the nodes behind it. The note itself always stays, also as an orphan.
- A rename or move in Nixe takes the graph along. Without a note, and when the note is no longer in the
  vault (deleted, or renamed outside Nixe), a message asks to open one.
- The local graph is fitted anew for each note. Its places are kept apart from those of the whole graph,
  which returns as it was left.

Mode and depth are saved with the filters (see [Saved choice](#saved-choice)); *Reset* leaves them.

## Groups

The switch *Groups* in the header collapses every group of *Color by* into one node (#1477): a top-level
folder, a tag or a root, with *None* by folder. It is a mode of the tab and not saved; *Reset* leaves it.

- `GraphGroups` (`features/graph/graph-groups.ts`) holds the expanded groups of the tab. `collapseGroups` in
  `graph-core.ts` builds the graph after the [filters](#filter-panel): every group that
  is not expanded becomes one node of kind `group` with the number of its shown nodes (`count`) at the place
  of its first node; the nodes of expanded groups and of no group (a note without folder or tag, an
  unresolved link by folder) stay. Edges are merged: one edge joins two nodes when any of what they stand for
  are linked, without duplicates (either direction counts once) and without self-links.
- A node's group is `groupOf`: the first of its groups that has a color, else its first one. All groups
  collapse, not only the eight with a color; a group node has its group's color, else the shared one.
- A group node grows with its count like a note with its links (`4 + 1.5 √count`, `radiusOf`). In 2D it is a
  ring with a double outline: the flat node template has a band between ring and fill (`GAP_INNER` to
  `GAP_OUTER`) that is the ring's color on every other node and the background on a group. In 3D it is a
  larger sphere. The nodes stay one mesh: two draw calls.
- Its name always shows, before the names of the notes and beyond their limit. Hovering it emphasizes its
  neighbor groups; it has no link preview and no menu.
- A click on a group node expands it: its notes show in its place, the others stay collapsed. Over the middle
  of the notes of an expanded group its name is a button; a click on it folds the group again, as does
  *Collapse all* in the header for every group. Switching *Groups* or *Color by* folds all.
- The picture does not jump (`groupStarts`): the notes of an expanded group start a little apart around the
  place of its node, and a group node that folds starts at the mean of the places of its notes. Neither is
  held, so the layout settles them.
- *Auto*, a second switch next to *Groups* (#1478), lets the zoom decide. The zoom is `camera.zoom` in 2D and
  `renderer.scale()` in 3D, as for the names. Below `GROUP_ZOOM` (0.8 px per layout unit) every group is
  collapsed; past `GROUP_ZOOM × 1.25` (`GROUP_HYSTERESIS`) the groups whose node is in view expand, and more
  expand as the view pans to them. Back below `GROUP_ZOOM` all fold again (`groupsOpenAt`: the gap is the
  hysteresis). The change waits `AUTO_DELAY` (250 ms) after the last zoom or pan, so a wheel turn restarts the
  layout once; with reduced motion it is made at once. It acts only after the user zoomed or panned, so
  *Fit* shows the result; expanded notes and folded groups start as with a click (`groupStarts`), and the
  layout runs for the changed nodes only. Switching *Auto* folds all.
- The [local graph](#local-graph) ignores the switches.

## Filter panel

*Filters* in the header shows and hides it: a button with a funnel icon, outlined while the panel is closed
and filled while it is open (`aria-expanded`), separated from the switches by a divider. When filters of the
panel differ from the defaults, the button shows how many in a badge (*Search*, *Folder*, *Hide folders*, *Tag*,
*Min. links*, *Orphans*, *Attachments* and *Unresolved links* count once each; *Color by* is no filter), also
with the panel closed. Its accessible name stays *Filters*; the count is its description (*Active filters: 2*).
The choices of the panel are kept per vault and survive closing the tab and a restart (see
[Saved choice](#saved-choice)). *Reset* returns to the defaults, saves those and so removes the badge.

| Control | Shows | Default |
|---|---|---|
| *Search* | the notes that match, in the syntax of the Search view (`graph_matches`), asked 200 ms after the last key; the newest answer wins, and it is asked again when the index changed | empty |
| *Folder* | what is in the folder or its sub folders; the path is relative to its folder of the workspace | all |
| *Hide folders* | a multi-select (with search) of the folders; a node in a chosen folder or its sub folders does not show, attachments included, and neither do its edges. The match is on `<folder>/`, so `Daily` leaves `Daily-old` alone. It wins over *Folder*, the name hides that folder in every root, the local graph's note stays, and the color groups still read the whole graph (`GraphFilter.hidden`) | none |
| *Tag* | the notes with the tag or a nested one, in any spelling of case | all |
| *Orphans* | off removes every node without a link to a shown node | on, off in a vault of more than 500 notes (`LARGE_GRAPH`); *Reset* returns to the default of the current count, and a switch by hand is saved with the other filters |
| *Min. links* | 0, 1, 2, 3, 5 or 10: removes every node with fewer links to shown nodes (distinct neighbors among those that passed search, folder, tag, attachments and unresolved; one pass, not repeated). *Orphans* off counts as at least 1; the local graph's note always stays | 0 |
| *Attachments* | the files notes link to or embed | off |
| *Unresolved links* | the targets that name no file | off |

Search, folder and tag combine with AND. They apply to every node: a search finds notes only and only
notes have tags, so with one of those two no attachment and no unresolved link shows; a folder keeps
its attachments. A line shows when both its ends do. When nothing is left, a message with *Reset*
stands in place of the graph; when the search fails, a message with *Retry*.

Nodes that stay keep their place, and a node that returns goes back to where it was. This is decided per
node: it is held when the layout once stood still with it there. A node that was still moving only starts
at its last place. A switch between 2D and 3D lays out anew, so no earlier place is held, also not that
of a hidden node.

*Color by* is *None*, *Folder* (the top-level folder), *Tag* (the first tag of the note that is among
the eight with the most notes) or *Root* (the folder of the workspace). The default is *Root* with
several folders, else *Folder* (#1348), so a vault shows its structure without a setting. At most eight groups have a color of their own
(`--nixe-graph-group-1` to `-8`, [theming.md](../theming.md)): roots in their order, folders and tags
by their number of notes in the whole vault, so a filter changes no color. All other nodes have the
node color. The legend at the lower left names the shown groups and, as *Other*, the shared color with
the number of shown groups that got none of their own. A note without a folder or a tag belongs to no
group: it has the node color and is not counted as *Other*.

## Saved choice

The filters, *Color by*, *Local graph* and *Depth* of a Graph tab are saved per vault folder in the app
setting `graphChoices` (#1476, `core/graph/graph-choices.ts`), like the recent notes of the switcher. A
new Graph tab starts with the choice of the last Graph tab of the same vault; another vault has its own.

- `GraphService.choiceOf` reads the entry of the vault open when the tab opens; the tab writes every
  change back 500 ms after the last one (`SAVE_DELAY`), always under that vault, also after a switch of
  vaults. A choice that equals the saved one is not written.
- The search text is not saved (the backend answers it and can be slow), nor whether the panel is open.
- A stored entry is read field by field (`parseChoice`): a field of the wrong type or value, or an unknown
  one, is ignored and keeps its default, so an older entry reads later filter fields with their defaults.
- When the graph of the vault has been read, a folder, a hidden folder or a tag of the restored choice that
  the graph no longer has is dropped, once.
- Moving or renaming a vault folder carries its entry; the entries of vaults no longer in the recent list
  are dropped, as with `recentNotes`.

## Pointer on a node

- The node, its neighbors in both directions and the links between it and them stand out; the links
  are drawn 3 px wide in `--nixe-graph-accent` over the others (#1349). All other nodes and edges fade. Leaving the node, a drag and the wheel in 3D end it.
- The [link preview](markdown-pipeline.md#link-preview-on-hover) of the note opens beside the node and follows its setting
  *Link preview* (always, or only with ⌘/Ctrl held). It works for the notes of every folder of a
  workspace; links and embeds inside it resolve in the first folder. Leaving the node and closing the
  tab close it. Attachments and unresolved links have no preview.
- A click on an attachment opens it as the file tree does; an unresolved link opens nothing and has no
  menu.
- Names (plain text, in full on one line below the node) show at the hovered node and its neighbors, at most 30, the best
  linked first. Without a hovered node, from 1.5 pixels per layout unit on (in 3D: at the point the
  camera looks at) the best linked notes in view are named, at most 40; below it the hubs still are: of
  the 8 best linked notes those with at least 3 links (`HUB_NAMES`, `HUB_LINKS`, #1350). A name sits on a
  backing of 85 % `--nixe-graph-background`, so it reads over edges.
- A click with the right button on a node opens a menu: *Open* (like a click on a note in the file
  tree, so in the preview tab), *Open in new tab* and, on a note only, *Mind map from here*, which
  opens the [mind map](../mind-map.md) with that note as start. A drag with that button opens none.

## 2D and 3D

The switch in the header changes the dimension of the open graph. The layout goes on from the current
positions (in 3D the notes leave the plane, in 2D they return to it), and the camera shows everything
again. The last choice is the app setting `graphDimensions` (`2` or `3`), with which the next Graph tab
starts; a missing or any other stored value is 2D. It has no entry on the settings page.

After a drag the 3D camera glides to its place (damping of `OrbitControls`); with reduced motion
(`prefers-reduced-motion`, read when the dimension is applied) it stops with the pointer.

With reduced motion the notes and the camera also do not travel while the layout runs. After a switch
the camera shows the current positions once, and the new ones appear when the layout rests. A new graph
shows its first positions, so there is something to see, and then those at rest.

A new graph grows its nodes in over 400 ms (`GROW_MS`), and the emphasis of a hovered node fades in and
out over 150 ms (`FADE_MS`), as does its glow (#1352). With reduced motion both are there at once.

## Parts

| File (`core/graph/`) | Role |
|---|---|
| `graph.service.ts` | reads `vault_graph`; the newest request wins |
| `graph-model.ts` | the nodes and links of the answer, node sizes |
| `graph-core.ts` | filtering, the neighborhood of a note, color groups, collapsed groups and their start places, the neighbors of a node, nodes ordered by their links |
| `local-note.service.ts` | the note of the local graph |
| `graph-camera.ts` | fit, pan, zoom, the pixel of a node and the node under the pointer in 2D |
| `graph-renderer.ts` | the `GraphRenderer` interface and its injection token `GRAPH_RENDERER` |
| `graph-scene.ts` | the three.js renderer: an orthographic camera in 2D; in 3D a perspective camera with `OrbitControls`, its fit and picking |
| `graph-shapes.ts` | the three.js geometry of a node: ring, fill and the gap of a group; diamond; the rough sphere |
| `graph-colors.ts` | the computed values of the `--nixe-graph-*` variables |

The positions come from the [force layout](graph-layout.md); a tab owns one and stops it when it closes,
and disposes the renderer, which gives up the WebGL context.

- [three.js](https://threejs.org) (MIT) is imported by `graph-scene.ts` only (`OrbitControls` of `three/addons` too), which is loaded with
  `import()` when the first Graph tab opens, so it is not in the initial bundle.
- All nodes are one mesh and all edges one `LineSegments`: two draw calls. A frame is drawn only after
  a change. The nodes are not instanced, and above 1000 of them each has few triangles (an octagon in 2D,
  an icosahedron in 3D instead of a disc of 20 and a sphere of 360): see [Large vaults](#large-vaults).
- The colors are in [theming.md](../theming.md). They are read again when the class of `<html>` or a
  style in `<head>` changes (scheme, theme, snippet).
- jsdom has no WebGL: specs provide a fake renderer through the token.

## Large vaults

Measured with a generated graph of 5000 notes and 15000 links (#1232), in a 1280×800 window:

| | 2D | 3D | Limit |
|---|---|---|---|
| First picture after the click on *Graph* | 0.6 s | 0.7–0.8 s | 3 s |
| Layout at rest | 10 s | 17–22 s | none |
| Median frame time while panning | 72–90 ms | 73–91 ms | 100 ms |

- Range of four runs on 2026-12-08: AMD Ryzen 7 5800H (16 threads), 30 GiB, Linux, with other work on
  the machine (load average about 15). The build is the demo dev server, not a release build.
- Headless Chromium draws WebGL **in software** (SwiftShader), on the processor. With a graphics
  card frames are expected to be much shorter; that was not measured, nor were WebKitGTK, WKWebView and
  WebView2.
- Before #1232 a frame took about 500 ms in 3D and above 100 ms in 2D: the software pays for every
  instance of an instanced mesh and for every triangle of 5000 spheres.

To repeat: `node scripts/graph-bench.mjs`. It starts the demo server (or reuses one on port 1422),
prints the machine, the WebGL renderer and the three numbers for 2D and 3D, and exits 1 when a limit is
missed. It is not part of CI, because a time limit on a shared runner is flaky.

- *First picture*: the first frame with positions of the layout (before that all notes are in one spot).
- *Layout at rest*: the layout worker says it is done.
- *Frame time*: the time between two pictures while the pointer pans, one move per animation frame; each
  picture is waited for with `readPixels`.
