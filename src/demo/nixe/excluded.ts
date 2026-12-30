// The commands of the app that the demo backend does not answer (#403), each with its reason.
// `demo.spec.ts` fails when a command of `core/file/backend-*.ts` or `core/terminal/terminal-backend.ts`
// is neither answered nor listed here, when a listed command is answered after all, and when an
// entry names a command the app no longer has. A call of an excluded command fails the run with its name.

const REWRITE = "rewrites links across notes in the Rust core; the demo vault only reads and edits";
const DISK = "writes to a disk the browser does not have";
const NETWORK = "needs a network, a remote and the GitHub CLI; the browser build has none";

export const EXCLUDED: Readonly<Record<string, string>> = {
  rename_role_folder: REWRITE,
  trash_path: REWRITE,
  link_target: REWRITE,
  trash_link_archive: REWRITE,
  restore_link_archive: REWRITE,
  move_links_batch: REWRITE,
  trash_links_batch: REWRITE,
  restore_links_batch: REWRITE,
  collection_contents: "asked before a delete of a collection, which the demo does not do",
  dissolve_collection: REWRITE,
  export_links: "writes a file the user chose with the save dialog; the demo has no file system",
  extract_preview: REWRITE,
  extract_text: REWRITE,
  merge_preview: REWRITE,
  merge_note: REWRITE,
  replace_preview: "the find-and-replace over the vault runs in the Rust core",
  replace_apply: "the find-and-replace over the vault runs in the Rust core",
  rename_tag: "rewrites the tags of every note in the Rust core; the demo has no undo for it",
  link_mention: REWRITE,
  undo_vault_operation: "the demo has no Git history of vault operations, so there is none to undo",
  git_restore_note: "restores a note from a Git object store the demo does not have",
  git_discard_note: "restores a note from a Git object store the demo does not have",
  git_checkpoint: "commits to a Git repository the demo does not have",
  git_commit_operation: "commits to a Git repository the demo does not have",
  vault_apply_profile: DISK,
  vault_profile_repositories:
    "lists the Git repositories with vault profiles, which the demo does not have",
  vault_profile_repository_add: NETWORK,
  vault_profile_repository_update: NETWORK,
  vault_profile_repository_confirm: DISK,
  vault_profile_repository_discard: DISK,
  vault_profile_repository_remove: DISK,
  vault_own_profiles: "reads the folder of the own vault profiles, which the demo does not have",
  vault_profile_copy: DISK,
  vault_profile_read: DISK,
  vault_profile_validate: DISK,
  vault_profile_write: DISK,
  vault_profile_delete: DISK,
  vault_profile_contents:
    "lists what the Rust core would save of the open vault as a profile, which the demo cannot write",
  vault_profile_from_vault: DISK,
  vault_init_git: DISK,
  save_attachment: DISK,
  save_to_inbox: DISK,
  import_attachment: DISK,
  write_export_file: DISK,
  print_export_pdf: DISK,
  report_export_note: DISK,
  export_site: DISK,
  relocate_vault: "called on iOS only, where the demo does not run",
  scan_document: "called on iOS only, where the demo does not run",
  "plugin:system-bars|setStyle": "called on Android only, where the demo does not run",
  android_release_check: "called on Android only, where the demo does not run",
  release_notes: NETWORK,
  git_clone_vault: NETWORK,
  git_clone_cancel: NETWORK,
  git_provider_login: NETWORK,
  git_provider_cancel: NETWORK,
};
