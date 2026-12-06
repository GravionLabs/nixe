# Evals

Evals of the skill groups `vault`, `school` and `teach`. They call a model, so they are not part of `pnpm test`.

- `skill-triggers.json`: per skill, prompts that should and should not trigger it (`skill`, `shouldTrigger`, `shouldNotTrigger`). Install the skills in a scratch folder (`npx skills add GravionLabs/nixe --skill <name> -y`), then send each prompt with `claude -p --output-format stream-json --verbose` from that folder and check which `Skill` tool call came first: a `shouldTrigger` prompt must call the skill, a `shouldNotTrigger` prompt must not. Repeat each prompt a few times (the choice varies) and compare the rates with an earlier run.
- `vault-inbox/mixed-inbox.json`: a case for `/vault-inbox`. `vault` holds the `language`, the `folders` (roles) and the folders that `existing` lists; `inbox` lists the files with their `content`. Build that vault in a scratch folder, run the prompt in it and check that every file is proposed for the folder of its role, that nothing is written before the approval and that a note that fits no role stays in the inbox.
- `vault-inbox/teacher-inbox.json`: the same for a vault with PARA and teacher roles: a textbook double page goes to a unit with its page numbers, a curriculum PDF to `curricula`, a scan with pupil names stays in the inbox with a message.
