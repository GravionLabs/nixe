# Evals

Evals of the skill groups `vault`, `school` and `teach`. They call a model, so they are not part of `pnpm test`.

The search is measured apart from the skills: see [Search](#search).

- `skill-triggers.json`: per skill, prompts that should and should not trigger it (`skill`, `shouldTrigger`, `shouldNotTrigger`). Install the skills in a scratch folder (`npx skills add GravionLabs/nixe --skill <name> -y`), then send each prompt with `claude -p --output-format stream-json --verbose` from that folder and check which `Skill` tool call came first: a `shouldTrigger` prompt must call the skill, a `shouldNotTrigger` prompt must not. Repeat each prompt a few times (the choice varies) and compare the rates with an earlier run.
- `vault-inbox/mixed-inbox.json`: a case for `/vault-inbox`. `vault` holds the `language`, the `folders` (roles) and the folders that `existing` lists; `inbox` lists the files with their `content`. Build that vault in a scratch folder, run the prompt in it and check that every file is proposed for the folder of its role, that nothing is written before the approval and that a note that fits no role stays in the inbox.
- `vault-inbox/teacher-inbox.json`: the same for a vault with PARA and teacher roles: a textbook double page goes to a unit with its page numbers, a curriculum PDF to `curricula`, a scan with pupil names stays in the inbox with a message.

## Search

`nixe eval <set.json> [--vault <dir>] [--json]` runs every query of a set through the keyword search of the app and reports the rank of the expected note and the hit rates in the first 5 and the first 10 (output: [docs/cli.md](../docs/cli.md#search-evaluation)). It calls no model and writes nothing to the vault.

A set is a JSON file:

```json
{
  "cases": [
    { "query": "bookmark to read later", "expected": "Links/Unread Page.md", "comment": "synonym" }
  ]
}
```

| Field | Required | Value |
|---|---|---|
| `cases` | yes | A list with at least one case; the only field of the file |
| `query` | yes | The query as typed in the search, not empty ([syntax](../docs/cli.md#query-syntax)) |
| `expected` | yes | The note that should be found: its path relative to the vault, with `/` and the extension, written as on disk |
| `comment` | no | Why the case is in the set |

Another field, another type, or an `expected` that the vault does not have is an error that names the case by its number (the first is 1).

The seed set is [`fixtures/search-eval.json`](../fixtures/search-eval.json) over `fixtures/vault` (it is outside `evals/`, so that CI runs its test when it changes):

```sh
cargo run --manifest-path src-tauri/Cargo.toml -- eval fixtures/search-eval.json --vault fixtures/vault
```

A new case changes the numbers that `src-tauri/tests/it/cli_eval.rs` expects.

### Sets over a private vault

A set over your own vault holds your queries and the names of your notes. **Do not commit it.** Keep it outside this repository, for example `~/nixe-evals/<vault>.json`, and pass its path:

```sh
nixe eval ~/nixe-evals/notes.json --vault ~/notes
```
