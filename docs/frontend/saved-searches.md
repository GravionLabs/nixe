# Saved searches

A search of the Search view, kept under a name in the vault (#1221).

- **Save**: the `+` in the header of the Search view, or the command *Save search* (`save-search`). Both open a name field filled with the query; Enter saves, Escape cancels. The whole text of the search field is stored, operators included. Upper and lower case of a name are equal: saving under an existing name replaces its query.
- **Run**: while the search field is empty, the view lists *Saved searches* by name. A click puts the query into the field and runs it.
- **Palette** (#1223): the `>` mode lists every saved search of the vault as *Search: <name>* in the group *Navigate*, with its query as the muted detail; running it opens the Search view with the query. The list follows saves, renames, deletes, a Git sync and the change of the vault; without a vault there is none. Settings → Shortcuts does not list these commands, as they differ per vault.
- **Menu** (#1222): the `…` button of a row (shown on hover and focus, always on a touch screen) and a right click open *Rename* and *Delete*; F2 and Delete on the row do the same.
- **Rename** edits the name in the row. Enter or leaving the field saves, Escape cancels, an empty name keeps the old one. A name another search has (upper and lower case being equal) is refused at the field; changing only the case of the own name works. After Enter or Escape the focus is on the row.
- **Delete** removes the search at once, without a question; the toast offers *Undo* for ten seconds. The focus goes to the next row, or to the search field when there is none. Undo does not overwrite a search saved under that name in the meantime (a notice says so) and does nothing in another vault.
- **Bookmarks** are separate: the star of the Search view bookmarks a query without a name ([bookmarks.md](bookmarks.md)).

## Recent queries

While the search field is empty, the view lists *Recent* below the saved searches (#1224): the last 10 queries of the session, newest first, each once.

- **Remembered**: on Enter in the field, when a result is opened, when the field is emptied in one step (its clear button, or select all and delete), and when a tag, a bookmark, a saved search or an entry of *Recent* runs it. The texts in between while typing or deleting are not.
- A click on an entry puts the query into the field and runs it, which moves it to the top. *Clear* empties the list.
- The list is in memory only (`SearchService.recent`): nothing is written to disk, and it is gone after a restart and when another vault opens.

## The file

`.nixe/searches.json` of the vault (not of the added folders of a workspace), sorted by name:

```json
{
  "searches": [
    {
      "name": "Open work",
      "query": "tag:#open path:work/"
    }
  ]
}
```

Keys Nixe does not know are kept, in the file and in an entry. The sort order does not depend on the language of the device, so two devices write the same order and Git merges it well.

## How it works

`SavedSearchesService` (`core/index/saved-searches.service.ts`) reads and writes the file through `read_vault_searches` and `write_vault_searches` (`searches.rs`).

- `SavedSearchCommandsService` (`core/index/saved-search-commands.service.ts`, created by `AppCommandsService.register()`) registers one command `saved-search:<name>` per search and removes the old ones when the list changes.
- It reads the file when a vault opens and when the vault watcher reports a change of it, for example after a Git sync.
- Save, rename, delete and Undo read the file again before they write and run one after the other, so no entry is lost. Rename and delete change only the entry with exactly that name; one that is gone by then leaves the file as it is.
- A file that cannot be read or is not valid (also one with Git conflict markers) is never overwritten: the list is empty and a notice says why. Repair the file to change the searches again.
- A failed write leaves the list as it was and shows a notice with the reason.
- Both commands get the vault they mean and refuse when another one is open by then, so a save never reaches the wrong vault.
