# Saved searches

A search of the Search view, kept under a name in the vault (#1221).

- **Save**: the `+` in the header of the Search view, or the command *Save search* (`save-search`). Both open a name field filled with the query; Enter saves, Escape cancels. The whole text of the search field is stored, operators included. Upper and lower case of a name are equal: saving under an existing name replaces its query.
- **Run**: while the search field is empty, the view lists *Saved searches* by name. A click puts the query into the field and runs it.
- **Bookmarks** are separate: the star of the Search view bookmarks a query without a name ([bookmarks.md](bookmarks.md)).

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

- It reads the file when a vault opens and when the vault watcher reports a change of it, for example after a Git sync.
- A save reads the file again before it writes, and saves run one after the other, so no entry is lost.
- A file that cannot be read or is not valid (also one with Git conflict markers) is never overwritten: the list is empty and a notice says why. Repair the file to save again.
- A failed write leaves the list as it was and shows a notice with the reason.
- Both commands get the vault they mean and refuse when another one is open by then, so a save never reaches the wrong vault.
