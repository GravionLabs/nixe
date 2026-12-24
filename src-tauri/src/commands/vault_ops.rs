//! Commands of the vault operations: relink, extract, merge, replace, folder roles, attachments.

use crate::access::Access;
use crate::command_error::{blocking, blocking_coded, CommandError};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use super::files::{referrers_of, vault_root_of};
use super::vault_git::identity_of;
use crate::*;

/// The last vault operation that is not undone yet (#241); `None` without Git.
#[tauri::command]
pub(crate) async fn last_vault_operation(
    state: State<'_, AppState>,
) -> Result<Option<git::Operation>, CommandError> {
    let root = vault_root_of(&state)?;
    blocking_coded(move || git::last_operation(&root)).await
}

/// Reverts the last vault operation as a new commit; refused when it conflicts (#241). With
/// `id` (the commit a toast names) it is refused when that is no longer the last one.
#[tauri::command]
pub(crate) async fn undo_vault_operation(
    state: State<'_, AppState>,
    id: Option<String>,
    name: Option<String>,
    email: Option<String>,
) -> Result<git::Operation, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    blocking_coded(move || match id {
        Some(id) => git::undo_named_operation(&root, &id, fallback.as_ref()),
        None => git::undo_operation(&root, fallback.as_ref()),
    })
    .await
}

/// The notes whose links a rename of `from` to `to` would rewrite; changes nothing. Walks the
/// vault on the blocking pool (#1647).
#[tauri::command]
pub(crate) async fn relink_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    from: String,
    to: String,
) -> Result<Vec<vault::relink::Change>, CommandError> {
    let (root, referrers) = (vault_root_of(&state)?, referrers_of(app));
    let preview =
        move || vault::relink::preview(&root, Path::new(&from), Path::new(&to), referrers);
    blocking(move || Ok(preview())).await
}

/// The notes an extraction would change; changes nothing. Runs on the blocking pool (#1647).
#[tauri::command]
pub(crate) async fn extract_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    target: String,
    what: vault::composer::What,
    embed: bool,
) -> Result<Vec<vault::composer::Change>, CommandError> {
    let root = vault_root_of(&state)?;
    blocking(move || {
        vault::composer::preview_extract(&root, &source, &what, &target, embed, referrers_of(app))
    })
    .await
}

/// Moves a selection or a section of `source` into the note `target` (created when missing) and
/// leaves a link or an embed. One batch for the watcher. Returns the notes that changed.
#[expect(
    clippy::too_many_arguments,
    reason = "one argument per field of the frontend call: the names are the IPC contract"
)]
#[tauri::command]
pub(crate) async fn extract_text(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    target: String,
    what: vault::composer::What,
    embed: bool,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::ops::Done<Vec<vault::composer::Change>>, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    let summary = format!(
        "extract: {} -> {}",
        vault::ops::display(&root, Path::new(&source)),
        vault::ops::display(&root, Path::new(&target))
    );
    blocking(move || {
        vault::ops::commit_around(
            &root,
            "extraction",
            fallback.as_ref(),
            || vault::composer::extract(&root, &source, &what, &target, embed, referrers_of(app)),
            |changes| {
                (
                    "extract",
                    format!("{summary}, {} notes changed", changes.len()),
                )
            },
        )
    })
    .await
}

/// The notes a merge of `source` into `target` would change; changes nothing. Runs on the
/// blocking pool (#1647).
#[tauri::command]
pub(crate) async fn merge_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    target: String,
) -> Result<Vec<vault::composer::Change>, CommandError> {
    let root = vault_root_of(&state)?;
    blocking(move || vault::composer::preview_merge(&root, &source, &target, referrers_of(app)))
        .await
}

/// Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`.
#[tauri::command]
pub(crate) async fn merge_note(
    app: AppHandle,
    state: State<'_, AppState>,
    source: String,
    target: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::ops::Done<Vec<vault::composer::Change>>, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = identity_of(name, email);
    let summary = format!(
        "merge: {} -> {}",
        vault::ops::display(&root, Path::new(&source)),
        vault::ops::display(&root, Path::new(&target))
    );
    blocking(move || {
        vault::ops::commit_around(
            &root,
            "merge",
            fallback.as_ref(),
            || vault::composer::merge(&root, &source, &target, referrers_of(app)),
            |changes| {
                (
                    "merge",
                    format!("{summary}{}", vault::ops::links_suffix(changes.len())),
                )
            },
        )
    })
    .await
}

/// Every replacement a find and replace would make, per note; changes nothing (#115).
#[tauri::command]
pub(crate) async fn replace_preview(
    state: State<'_, AppState>,
    options: vault::replace::Options,
) -> Result<Vec<vault::replace::NoteReplacements>, CommandError> {
    let root = vault_root_of(&state)?;
    crate::command_error::blocking(move || vault::replace::preview(&root, &options)).await
}

/// Replaces in the vault as one batch. In a Git repository the open changes are committed first,
/// so that `git revert` undoes the replacement as a whole; a failing commit stops the batch.
#[tauri::command]
pub(crate) async fn replace_apply(
    state: State<'_, AppState>,
    options: vault::replace::Options,
    exclusions: vault::replace::Exclusions,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::replace::Applied, CommandError> {
    let root = vault_root_of(&state)?;
    let fallback = match (name, email) {
        (Some(name), Some(email)) => Some(git::Identity { name, email }),
        _ => None,
    };
    crate::command_error::blocking(move || {
        vault::replace::apply_with_checkpoint(&root, &options, &exclusions, fallback.as_ref())
    })
    .await
}

/// Turns the plain-text mention of `target` at `line`/`start..end` of the note `source` (both
/// vault-relative) into a `[[link]]`. Refuses when the note changed since the mention was listed.
#[tauri::command]
pub(crate) fn link_mention(
    state: State<'_, AppState>,
    source: String,
    target: String,
    line: usize,
    start: usize,
    end: usize,
    text: String,
) -> Result<(), CommandError> {
    let root = vault_root_of(&state)?;
    let content = std::fs::read_to_string(root.join(&source))
        .map_err(|e| CommandError::read(format!("{source}: {e}")))?;
    let title = target
        .rsplit('/')
        .next()
        .map(|n| n.rsplit_once('.').map_or(n, |(stem, _)| stem))
        .unwrap_or(&target);
    (vault::mentions::link_in_note(&root, &source, &content, (line, start, end), &text, title))
        .map_err(CommandError::from)
}

/// Where a new note goes, from `.nixe/config.json` of the vault or else the vault root.
#[tauri::command]
pub(crate) fn new_note_location(
    state: State<'_, AppState>,
) -> Result<fileops::NewNoteLocation, CommandError> {
    Ok(fileops::new_note_location(&vault_root_of(&state)?))
}

/// The template folder from `.nixe/config.json` of the vault; `None` when it names none.
#[tauri::command]
pub(crate) fn template_folder(state: State<'_, AppState>) -> Result<Option<String>, CommandError> {
    Ok(fileops::template_folder(&vault_root_of(&state)?))
}

/// The Daily notes settings from `.nixe/config.json` of the vault.
#[tauri::command]
pub(crate) fn daily_notes_config(
    state: State<'_, AppState>,
) -> Result<fileops::DailyNotesConfig, CommandError> {
    Ok(fileops::daily_notes_config(&vault_root_of(&state)?))
}

/// `language`, `folders` and `files` of `.nixe/config.json` of the vault; empty when it has none.
#[tauri::command]
pub(crate) fn vault_layout(
    state: State<'_, AppState>,
) -> Result<vault::config::Layout, CommandError> {
    Ok(vault::config::layout(&vault_root_of(&state)?))
}

/// The faults of `.nixe/config.json` that its JSON Schema cannot carry (#1090), each with its JSON
/// path. `text` is the content of an editor; without it the file of the vault is read. Read-only.
#[tauri::command]
pub(crate) fn validate_vault_config(
    state: State<'_, AppState>,
    text: Option<String>,
) -> Result<Vec<vault::config::Fault>, CommandError> {
    match text {
        Some(text) => Ok(vault::config::validate(&text)),
        None => Ok(vault::config::validate_vault(&vault_root_of(&state)?)?),
    }
}

/// The text the editor of the vault configuration opens with (#1091): `.nixe/config.json`, else the
/// configuration in effect. Read-only.
#[tauri::command]
pub(crate) fn read_vault_config(
    state: State<'_, AppState>,
) -> Result<vault::config::ConfigText, CommandError> {
    Ok(vault::config::read_text(&vault_root_of(&state)?)?)
}

/// Writes `.nixe/config.json` from the text of the editor after validating it (#1091); `expected`
/// is the file as the editor read it (`null`: there was none). Refused with the first fault, or with
/// `changed-on-disk` when the file differs now. Returns the new layout.
#[tauri::command]
pub(crate) fn write_vault_config(
    state: State<'_, AppState>,
    text: String,
    expected: Option<String>,
) -> Result<vault::config::Layout, CommandError> {
    let root = vault_root_of(&state)?;
    vault::config::write_text(&root, &text, expected.as_deref())?;
    Ok(vault::config::layout(&root))
}

/// Sets the folder role `role` on the folder `path` (vault-relative) in `.nixe/config.json` (#446).
#[tauri::command]
pub(crate) fn set_folder_role(
    state: State<'_, AppState>,
    path: String,
    role: String,
    description: Option<String>,
    replace: Option<bool>,
) -> Result<vault::config::Layout, CommandError> {
    let root = vault_root_of(&state)?;
    vault::config::set_folder_role(
        &root,
        &path,
        &role,
        description.as_deref(),
        replace.unwrap_or(false),
    )?;
    Ok(vault::config::layout(&root))
}

/// Writes `inbox.convert` of `.nixe/config.json` (#949); returns the new layout.
#[tauri::command]
pub(crate) fn set_inbox_convert(
    state: State<'_, AppState>,
    on: bool,
) -> Result<vault::config::Layout, CommandError> {
    let root = vault_root_of(&state)?;
    vault::config::set_inbox_convert(&root, on)?;
    Ok(vault::config::layout(&root))
}

/// Changes the folder of the role `role` to `path` by renaming the folder (#1092); the roles
/// below it and the links follow as for a rename in the file tree. `from` is the folder to rename
/// when the config names the new one already. Refused with `target-exists: <path>` when the
/// target exists. Returns the new layout.
#[tauri::command]
pub(crate) async fn rename_role_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    role: String,
    path: String,
    from: Option<String>,
    name: Option<String>,
    email: Option<String>,
) -> Result<vault::config::Layout, CommandError> {
    let (root, fallback) = (vault_root_of(&state)?, identity_of(name, email));
    blocking(move || {
        vault::ops::rename_role_folder(
            &root,
            &role,
            &path,
            from.as_deref(),
            fallback.as_ref(),
            referrers_of(app),
        )?;
        Ok(vault::config::layout(&root))
    })
    .await
}

/// Removes the role of the folder `path` from `.nixe/config.json` (#446).
#[tauri::command]
pub(crate) fn remove_folder_role(
    state: State<'_, AppState>,
    path: String,
) -> Result<vault::config::Layout, CommandError> {
    let root = vault_root_of(&state)?;
    vault::config::remove_folder_role(&root, &path)?;
    Ok(vault::config::layout(&root))
}

/// Imports the `.obsidian/` settings into `.nixe/` when the vault has no `.nixe/config.json`
/// (#441); the report says what was written. Nothing is committed.
#[tauri::command]
pub(crate) fn import_obsidian_settings(
    state: State<'_, AppState>,
) -> Result<vault::import::ImportReport, CommandError> {
    Ok(vault::import::import_obsidian(&vault_root_of(&state)?))
}

/// Saves pasted bytes as `name` in the attachment folder of `note`, converted when it is the
/// inbox (#949); returns the vault-relative paths and a failed conversion.
#[tauri::command]
pub(crate) fn save_attachment(
    state: State<'_, AppState>,
    note: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<attachments::Attached, CommandError> {
    (attachments::save_bytes(&vault_root_of(&state)?, Path::new(&note), &name, &bytes))
        .map_err(CommandError::from)
}

/// Saves a picked photo as `name` into the inbox of the vault, converted while `inbox.convert` is
/// on (#1396); returns the vault-relative path and a failed conversion.
#[tauri::command]
pub(crate) fn save_to_inbox(
    state: State<'_, AppState>,
    name: String,
    bytes: Vec<u8>,
) -> Result<attachments::Attached, CommandError> {
    (attachments::save_to_inbox(&vault_root_of(&state)?, &name, &bytes)).map_err(CommandError::from)
}

/// Brings a dropped file into the vault (copied into the attachment folder of `note` unless it
/// already lies in the vault), converted when the folder is the inbox (#949); returns the
/// vault-relative paths and a failed conversion. The source is only read.
#[tauri::command]
pub(crate) fn import_attachment(
    state: State<'_, AppState>,
    access: State<'_, Access>,
    note: String,
    source: String,
) -> Result<attachments::Attached, CommandError> {
    access.readable(Path::new(&source))?;
    (attachments::import_file(
        &vault_root_of(&state)?,
        Path::new(&note),
        Path::new(&source),
    ))
    .map_err(CommandError::from)
}

/// How links to notes are written, from `.nixe/config.json` of the vault.
#[tauri::command]
pub(crate) fn link_format(
    state: State<'_, AppState>,
) -> Result<vault::relink::LinkFormat, CommandError> {
    Ok(vault::relink::link_format(&vault_root_of(&state)?))
}

/// The app data folder, where the own profiles lie (#1241); `None` when the system has none.
fn app_data_of(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok()
}

/// The vault profiles (ADR 0019, #1099), built-in, own and of confirmed repositories: names and descriptions per language, the
/// languages, the skills and the source of each. A faulty own profile is left out and logged. Any
/// profiles combine; `vault_apply_profile` applies them in turn.
#[tauri::command]
pub(crate) async fn vault_profiles(
    app: AppHandle,
) -> Result<Vec<vault::profile::ProfileInfo>, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || profile_list(app_data.as_deref())).await
}

fn profile_list(app_data: Option<&Path>) -> Result<Vec<vault::profile::ProfileInfo>, String> {
    let (list, faults) = vault::profile::list(app_data)?;
    for fault in faults {
        log::warn!("{fault}");
    }
    Ok(list)
}

/// The folder of the own profiles and the faults of those `vault_profiles` leaves out (#1242).
#[tauri::command]
pub(crate) async fn vault_own_profiles(
    app: AppHandle,
) -> Result<vault::profile::Own, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || vault::profile::own(app_data.as_deref())).await
}

/// Copies the built-in profile `from` to the own profile `id` named `name` (#1242).
#[tauri::command]
pub(crate) async fn vault_profile_copy(
    app: AppHandle,
    from: String,
    id: String,
    name: String,
) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::copy(app_data.as_deref(), &from, &id, &name)
    })
    .await
}

/// What the open vault saved as a profile would hold (#1244). Read-only.
#[tauri::command]
pub(crate) async fn vault_profile_contents(
    state: State<'_, AppState>,
) -> Result<vault::profile::Contents, CommandError> {
    let root = vault_root_of(&state)?;
    crate::command_error::blocking(move || vault::profile::contents(&root)).await
}

/// Saves the open vault as the own profile `id` named `name` (#1244). `expected` is what
/// `vault_profile_contents` listed; refused with `changed-on-disk` when the vault differs now.
#[tauri::command]
pub(crate) async fn vault_profile_from_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    name: String,
    expected: vault::profile::Contents,
) -> Result<(), CommandError> {
    let (app_data, root) = (app_data_of(&app), vault_root_of(&state)?);
    crate::command_error::blocking(move || {
        vault::profile::save(app_data.as_deref(), &root, &id, &name, &expected)
    })
    .await
}

/// The `profile.json` of the own profile `id`, for the editor (#1243). Read-only.
#[tauri::command]
pub(crate) async fn vault_profile_read(
    app: AppHandle,
    id: String,
) -> Result<vault::config::ConfigText, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || vault::profile::read(app_data.as_deref(), &id)).await
}

/// The faults `text` would have as the manifest of the own profile `id`: of the schema, of the id,
/// the own roles and the assets, each with its JSON path (#1243). Read-only.
#[tauri::command]
pub(crate) async fn vault_profile_validate(
    app: AppHandle,
    id: String,
    text: String,
) -> Result<Vec<vault::config::Fault>, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::validate(app_data.as_deref(), &id, &text)
    })
    .await
}

/// Writes the manifest of the own profile `id` as typed (#1243); `expected` is the file as the
/// editor read it (`null`: there was none). Refused with the first fault, or with
/// `changed-on-disk` when the file differs now.
#[tauri::command]
pub(crate) async fn vault_profile_write(
    app: AppHandle,
    id: String,
    text: String,
    expected: Option<String>,
) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::write(app_data.as_deref(), &id, &text, expected.as_deref())
    })
    .await
}

/// Moves the folder of the own profile `id` to the trash of the system (#1242).
#[cfg(desktop)]
#[tauri::command]
pub(crate) async fn vault_profile_delete(app: AppHandle, id: String) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::delete(app_data.as_deref(), &id, to_system_trash)
    })
    .await
}

#[cfg(desktop)]
fn to_system_trash(path: &Path) -> Result<(), String> {
    #[cfg_attr(
        not(target_os = "macos"),
        expect(unused_mut, reason = "only macOS changes the delete method")
    )]
    let mut trash = trash::TrashContext::new();
    // The default asks Finder by AppleScript, which needs the user's permission.
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        trash.set_delete_method(DeleteMethod::NsFileManager);
    }
    trash
        .delete(path)
        .map_err(|e| format!("{}: {e}", path.display()))
}

/// The confirmed Git repositories with profiles and what is refused in them (#1246). Read-only.
#[tauri::command]
pub(crate) async fn vault_profile_repositories(
    app: AppHandle,
) -> Result<Vec<vault::profile::RepositoryInfo>, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || vault::profile::repositories(app_data.as_deref())).await
}

/// Fetches the repository at `url` and returns what it brings; nothing of it is offered before
/// `vault_profile_repository_confirm` (#1246).
#[tauri::command]
pub(crate) async fn vault_profile_repository_add(
    app: AppHandle,
    url: String,
) -> Result<vault::profile::Review, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::add_repository(app_data.as_deref(), &url, &credentials::PLATFORM_STORE)
    })
    .await
}

/// Fetches the repository `id` again and returns what its newest commit changes; the confirmed one
/// stays in use (#1246).
#[tauri::command]
pub(crate) async fn vault_profile_repository_update(
    app: AppHandle,
    id: String,
) -> Result<vault::profile::Review, CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::update_repository(app_data.as_deref(), &id, &credentials::PLATFORM_STORE)
    })
    .await
}

/// Puts the commit the user was shown into use (#1246); another one is refused.
#[tauri::command]
pub(crate) async fn vault_profile_repository_confirm(
    app: AppHandle,
    id: String,
    commit: String,
) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::confirm_repository(app_data.as_deref(), &id, &commit)
    })
    .await
}

/// Drops a repository that was fetched and not confirmed (#1246).
#[tauri::command]
pub(crate) async fn vault_profile_repository_discard(
    app: AppHandle,
    id: String,
) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::discard_repository(app_data.as_deref(), &id)
    })
    .await
}

/// Removes the repository `id` with its clone; no vault changes (#1246).
#[tauri::command]
pub(crate) async fn vault_profile_repository_remove(
    app: AppHandle,
    id: String,
) -> Result<(), CommandError> {
    let app_data = app_data_of(&app);
    crate::command_error::blocking(move || {
        vault::profile::remove_repository(app_data.as_deref(), &id)
    })
    .await
}

/// Sets the profiles `profiles` up in `folder` in `language` (`None`: the vault's, else English)
/// and returns one report per profile, or the refusal. `dry_run` returns the reports of what
/// would be created and writes nothing (#1099). The folder need not be a vault yet.
#[tauri::command]
pub(crate) async fn vault_apply_profile(
    app: AppHandle,
    access: State<'_, Access>,
    folder: String,
    profiles: Vec<String>,
    language: Option<String>,
    dry_run: Option<bool>,
) -> Result<Vec<vault::profile::Report>, CommandError> {
    access.folder(Path::new(&folder))?;
    apply_profiles(app_data_of(&app), folder, profiles, language, dry_run).await
}

async fn apply_profiles(
    app_data: Option<PathBuf>,
    folder: String,
    profiles: Vec<String>,
    language: Option<String>,
    dry_run: Option<bool>,
) -> Result<Vec<vault::profile::Report>, CommandError> {
    let dry_run = dry_run.unwrap_or(false);
    crate::command_error::blocking(move || {
        vault::profile::apply_all(
            app_data.as_deref(),
            &profiles,
            language.as_deref(),
            Path::new(&folder),
            dry_run,
        )
    })
    .await
}

/// Creates a vault of `profiles` in `folder` (#1088): the folder must not exist or be empty, so
/// no existing file is touched. `dry_run` only checks and plans. A refusal while writing removes
/// what this run created (the folder itself when it did not exist before, else its content, which
/// was empty), so no half vault stays.
#[tauri::command]
pub(crate) async fn vault_create_from_profiles(
    app: AppHandle,
    access: State<'_, Access>,
    folder: String,
    profiles: Vec<String>,
    language: Option<String>,
    dry_run: Option<bool>,
    skills_note: Option<String>,
) -> Result<Vec<vault::profile::Report>, CommandError> {
    let dry_run = dry_run.unwrap_or(false);
    let app_data = app_data_of(&app);
    access.folder(Path::new(&folder))?;
    crate::command_error::blocking(move || {
        let note = vault::profile::SkillsNote::parse(skills_note.as_deref())?;
        create_from_profiles(
            app_data.as_deref(),
            Path::new(&folder),
            &profiles,
            language.as_deref(),
            dry_run,
            note,
        )
    })
    .await
}

/// Makes the folder of a new vault a Git repository with the `.gitignore` block and one commit of
/// its files; `remote` becomes `origin` (#1100). The folder and its files stay as they are on a
/// failure.
#[tauri::command]
pub(crate) async fn vault_init_git(
    access: State<'_, Access>,
    folder: String,
    remote: Option<String>,
    name: Option<String>,
    email: Option<String>,
) -> Result<String, CommandError> {
    let fallback = identity_of(name, email).or_else(|| {
        Some(git::Identity {
            name: "Nixe".into(),
            email: "nixe@localhost".into(),
        })
    });
    access.folder(Path::new(&folder))?;
    blocking_coded(move || {
        git::init_vault(Path::new(&folder), remote.as_deref(), fallback.as_ref())
    })
    .await
}

fn create_from_profiles(
    app_data: Option<&Path>,
    folder: &Path,
    profiles: &[String],
    language: Option<&str>,
    dry_run: bool,
    skills_note: vault::profile::SkillsNote,
) -> Result<Vec<vault::profile::Report>, String> {
    let existed = folder.exists();
    if existed {
        if !folder.is_dir() {
            return Err(format!("{} is not a folder", folder.display()));
        }
        let mut entries = std::fs::read_dir(folder).map_err(|e| e.to_string())?;
        if entries.next().is_some() {
            return Err(format!(
                "{} is not empty: choose an empty or a new folder",
                folder.display()
            ));
        }
    }
    if dry_run {
        // Planned against an empty folder; a folder that is not there yet is planned the same.
        let mut reports = vault::profile::apply_all(app_data, profiles, language, folder, true)?;
        vault::profile::write_welcome(app_data, profiles, &mut reports, skills_note, folder, true)?;
        return Ok(reports);
    }
    if !existed {
        std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    }
    let result = vault::profile::apply_all(app_data, profiles, language, folder, false).and_then(
        |mut reports| {
            vault::profile::write_welcome(
                app_data,
                profiles,
                &mut reports,
                skills_note,
                folder,
                false,
            )?;
            Ok(reports)
        },
    );
    if result.is_err() {
        if existed {
            if let Ok(entries) = std::fs::read_dir(folder) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let _ = if path.is_dir() {
                        std::fs::remove_dir_all(&path)
                    } else {
                        std::fs::remove_file(&path)
                    };
                }
            }
        } else {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
    result
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn vault_profiles_returns_the_three_built_in_profiles() {
        let list = profile_list(None).unwrap();
        let ids: Vec<&str> = list.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["para", "school", "teacher"]);
    }

    #[tokio::test]
    async fn vault_apply_profile_with_dry_run_writes_nothing_and_reports_the_real_paths() {
        let dir = TestDir::new("nixe-cmd-profile-");
        let folder = dir.to_string_lossy().to_string();
        let ids = vec!["school".to_string()];
        let planned = apply_profiles(None, folder.clone(), ids.clone(), None, Some(true))
            .await
            .unwrap();
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 0);
        let real = apply_profiles(None, folder.clone(), ids, None, None)
            .await
            .unwrap();
        assert_eq!(
            serde_json::to_value(&planned).unwrap(),
            serde_json::to_value(&real).unwrap()
        );
        assert!(dir.join(".nixe/config.json").is_file());
        let err = apply_profiles(None, folder, vec!["nope".into()], None, None)
            .await
            .unwrap_err();
        assert!(serde_json::to_string(&err).unwrap().contains("nope"));
    }

    #[test]
    fn a_vault_is_created_from_a_copied_profile() {
        let data = TestDir::new("nixe-cmd-copy-");
        let dir = TestDir::new("nixe-cmd-copy-vault-");
        vault::profile::copy(Some(&data), "para", "my-para", "My PARA").unwrap();
        assert!(profile_list(Some(&data))
            .unwrap()
            .iter()
            .any(|p| p.id == "my-para"));

        let folder = dir.join("New");
        create_from_profiles(
            Some(&data),
            &folder,
            &["my-para".into()],
            None,
            false,
            vault::profile::SkillsNote::Installing,
        )
        .unwrap();
        assert!(folder.join("Projects").is_dir());
        assert!(folder.join("Welcome.md").is_file());
    }

    #[test]
    fn create_from_profiles_refuses_a_folder_that_is_not_empty() {
        let dir = TestDir::new("nixe-cmd-create-full-");
        std::fs::write(dir.join("note.md"), "x").unwrap();
        let err = create_from_profiles(
            None,
            &dir,
            &["para".into()],
            None,
            false,
            vault::profile::SkillsNote::Installing,
        )
        .unwrap_err();
        assert!(err.contains("not empty"));
        assert!(create_from_profiles(
            None,
            &dir,
            &["para".into()],
            None,
            true,
            vault::profile::SkillsNote::Installing
        )
        .is_err());
        assert_eq!(std::fs::read_dir(&*dir).unwrap().count(), 1);
    }

    #[test]
    fn create_from_profiles_makes_a_new_folder_and_equals_apply() {
        let dir = TestDir::new("nixe-cmd-create-new-");
        let target = dir.join("made/vault");
        let ids = vec!["school".to_string()];
        let planned = create_from_profiles(
            None,
            &target,
            &ids,
            Some("de"),
            true,
            vault::profile::SkillsNote::Installing,
        )
        .unwrap();
        assert!(!target.exists());
        let real = create_from_profiles(
            None,
            &target,
            &ids,
            Some("de"),
            false,
            vault::profile::SkillsNote::Installing,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(&planned).unwrap(),
            serde_json::to_value(&real).unwrap()
        );
        let other = TestDir::new("nixe-cmd-create-ref-");
        let reference = vault::profile::apply_all(None, &ids, Some("de"), &other, false).unwrap();
        // The same, plus the welcome note that only a new vault gets.
        let mut with_welcome = real.clone();
        let paths = &mut with_welcome[0].paths;
        assert_eq!(paths.pop().unwrap().path, "Willkommen.md");
        assert_eq!(
            serde_json::to_value(&reference).unwrap(),
            serde_json::to_value(&with_welcome).unwrap()
        );
        assert!(target.join("Willkommen.md").is_file());
        assert!(!other.join("Willkommen.md").exists());
    }

    #[test]
    fn create_from_profiles_removes_what_a_failed_run_created() {
        let dir = TestDir::new("nixe-cmd-create-fail-");
        // An unknown second id fails after the first profile wrote: the new folder goes.
        let target = dir.join("new");
        let err = create_from_profiles(
            None,
            &target,
            &["para".into(), "nope".into()],
            None,
            false,
            vault::profile::SkillsNote::Installing,
        );
        assert!(err.is_err());
        assert!(!target.exists());
        let empty = dir.join("empty");
        std::fs::create_dir(&empty).unwrap();
        assert!(create_from_profiles(
            None,
            &empty,
            &["nope".into()],
            None,
            false,
            vault::profile::SkillsNote::Installing
        )
        .is_err());
        assert!(empty.is_dir());
        assert_eq!(std::fs::read_dir(&empty).unwrap().count(), 0);
    }
}
