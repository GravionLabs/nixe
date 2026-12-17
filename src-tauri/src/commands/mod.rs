//! The Tauri commands by topic, and the one list of them that `generate_handler!` registers.

pub(crate) mod export;
pub(crate) mod files;
pub(crate) mod reader;
pub(crate) mod settings;
pub(crate) mod vault_git;
pub(crate) mod vault_ops;
pub(crate) mod watch;
pub(crate) mod workspace;

/// The command handler of the app: every command that is in each build, plus the `extra` ones of
/// the build (the own locations of a debug or mobile build). The only list of commands, so a
/// command cannot be in one build and missing from the other. Paths are those seen from `lib.rs`.
macro_rules! command_handler {
    ($($extra:tt)*) => {
        tauri::generate_handler![
            commands::export::take_pending_file,
            #[cfg(desktop)]
            commands::export::take_pending_export,
            #[cfg(desktop)]
            commands::export::finish_export,
            #[cfg(desktop)]
            commands::export::report_export_note,
            commands::export::write_export_file,
            #[cfg(desktop)]
            commands::export::print_export_pdf,
            commands::export::export_site,
            commands::reader::read_data_uri,
            commands::reader::read_bundled_data_uri,
            commands::files::read_text_file,
            commands::files::read_vault_file,
            commands::reader::read_epub,
            commands::reader::read_pdf,
            commands::reader::download_epub,
            commands::reader::read_epub_position,
            commands::reader::write_epub_position,
            commands::reader::read_pdf_position,
            commands::reader::write_pdf_position,
            commands::reader::highlight_add,
            commands::reader::highlight_list,
            commands::reader::highlight_get,
            commands::reader::highlight_set_comment,
            commands::reader::highlight_remove,
            commands::files::write_text_file,
            commands::files::replace_text_file,
            commands::files::create_file,
            commands::files::create_dir,
            commands::files::rename_path,
            commands::vault_ops::relink_preview,
            commands::vault_ops::extract_preview,
            commands::vault_ops::extract_text,
            commands::vault_ops::merge_preview,
            commands::vault_ops::merge_note,
            commands::vault_ops::last_vault_operation,
            commands::vault_ops::undo_vault_operation,
            commands::vault_ops::replace_preview,
            commands::vault_ops::replace_apply,
            commands::files::trash_path,
            commands::files::conflict_pair,
            commands::files::resolve_conflict,
            commands::vault_ops::new_note_location,
            commands::vault_ops::template_folder,
            commands::vault_ops::daily_notes_config,
            commands::vault_ops::link_format,
            commands::settings::read_app_settings,
            commands::settings::write_app_settings,
            commands::settings::read_appearance,
            commands::settings::appearance_dir,
            commands::workspace::relocate_vault,
            commands::workspace::device_vaults,
            commands::workspace::workspace_list,
            commands::workspace::workspace_load,
            commands::workspace::workspace_save,
            commands::workspace::workspace_delete,
            commands::workspace::workspace_add_root,
            commands::workspace::workspace_variable_choices,
            commands::workspace::workspace_rename_root,
            commands::workspace::workspace_resolve_links,
            commands::settings::read_folds,
            commands::settings::write_folds,
            commands::settings::read_vault_workspace,
            commands::settings::write_vault_workspace,
            commands::settings::read_vault_bookmarks,
            commands::settings::write_vault_bookmarks,
            commands::settings::read_vault_searches,
            commands::settings::write_vault_searches,
            commands::settings::read_app_bookmarks,
            commands::settings::write_app_bookmarks,
            commands::settings::set_menu_shortcuts,
            commands::settings::obsidian_settings,
            commands::vault_ops::vault_layout,
            commands::vault_ops::validate_vault_config,
            commands::vault_ops::read_vault_config,
            commands::vault_ops::write_vault_config,
            commands::vault_ops::set_folder_role,
            commands::vault_ops::vault_profiles,
            commands::vault_ops::vault_own_profiles,
            commands::vault_ops::vault_profile_copy,
            commands::vault_ops::vault_profile_contents,
            commands::vault_ops::vault_profile_from_vault,
            commands::vault_ops::vault_profile_read,
            commands::vault_ops::vault_profile_validate,
            commands::vault_ops::vault_profile_write,
            #[cfg(desktop)]
            commands::vault_ops::vault_profile_delete,
            commands::vault_ops::vault_profile_repositories,
            commands::vault_ops::vault_profile_repository_add,
            commands::vault_ops::vault_profile_repository_update,
            commands::vault_ops::vault_profile_repository_confirm,
            commands::vault_ops::vault_profile_repository_discard,
            commands::vault_ops::vault_profile_repository_remove,
            commands::vault_ops::vault_apply_profile,
            commands::vault_ops::vault_create_from_profiles,
            commands::vault_ops::vault_init_git,
            commands::vault_ops::remove_folder_role,
            commands::vault_ops::rename_role_folder,
            commands::vault_ops::set_inbox_convert,
            commands::vault_ops::import_obsidian_settings,
            commands::vault_ops::save_attachment,
            commands::vault_ops::import_attachment,
            commands::vault_ops::save_to_inbox,
            commands::files::is_utf8_file,
            commands::files::is_file,
            commands::files::is_dir,
            commands::files::path_exists,
            commands::files::list_dir,
            commands::files::list_folders,
            commands::files::find_wiki_root,
            commands::files::find_vault_root,
            commands::files::list_vault_files,
            index::commands::index_start,
            index::commands::index_status,
            index::commands::notes,
            index::commands::note_meta,
            index::commands::backlinks,
            index::commands::related_notes,
            index::commands::unlinked_mentions,
            commands::vault_ops::link_mention,
            index::commands::tags,
            index::commands::properties,
            index::commands::notes_by_property,
            index::commands::base_views,
            index::commands::base_query,
            index::commands::link_reader_notes,
            index::commands::tasks,
            links::cards::open_link_archive,
            links::share::share_queue_pending,
            #[cfg(desktop)]
            links::queue::link_archive_states,
            #[cfg(desktop)]
            links::manage::link_target,
            #[cfg(desktop)]
            links::manage::move_link_archive,
            #[cfg(desktop)]
            links::manage::trash_link_archive,
            #[cfg(desktop)]
            links::manage::restore_link_archive,
            #[cfg(desktop)]
            links::batch::move_links_batch,
            #[cfg(desktop)]
            links::batch::trash_links_batch,
            #[cfg(desktop)]
            links::batch::restore_links_batch,
            #[cfg(desktop)]
            links::collections::link_colors,
            #[cfg(desktop)]
            links::collections::set_link_color,
            #[cfg(desktop)]
            links::collections::collection_contents,
            #[cfg(desktop)]
            links::collections::dissolve_collection,
            #[cfg(desktop)]
            links::collections::export_links,
            index::commands::search_notes,
            index::commands::workspace_index,
            index::commands::search_workspace,
            index::commands::workspace_notes,
            index::commands::mind_map,
            index::commands::vault_graph,
            index::commands::graph_matches,
            index::commands::vault_health,
            index::commands::check_dead_links,
            #[cfg(desktop)]
            links::render::clip_link,
            #[cfg(desktop)]
            links::queue::archive_link_again,
            commands::watch::watch_file,
            commands::watch::watch_roots,
            commands::vault_git::git_vault_status,
            commands::vault_git::git_repo_size,
            commands::vault_git::git_gitignore_missing,
            commands::vault_git::git_gitignore_add,
            commands::vault_git::git_gitignore_dismiss,
            commands::vault_git::git_vault_commit,
            commands::vault_git::git_discard_note,
            commands::vault_git::git_checkpoint,
            commands::vault_git::git_commit_operation,
            commands::vault_git::git_restore_note,
            commands::vault_git::git_note_history,
            commands::vault_git::git_note_version,
            commands::vault_git::git_deleted_notes,
            commands::vault_git::git_recent_notes,
            commands::vault_git::git_changes_between,
            commands::vault_git::git_rev_at,
            commands::vault_git::git_vault_log,
            commands::vault_git::git_review_branches,
            commands::vault_git::git_review_changes,
            commands::vault_git::git_review_hunks,
            commands::vault_git::git_review_finish,
            commands::vault_git::git_review_state_load,
            commands::vault_git::git_review_state_save,
            commands::vault_git::git_vault_sync,
            plugins::plugins_list,
            plugins::plugin_set_enabled,
            plugins::plugin_data_load,
            plugins::plugin_data_save,
            logging::log_command_error,
            logging::log_write,
            logging::log_path,
            logging::log_read,
            logging::log_set_level,
            credentials::git_token_status,
            credentials::git_token_set,
            credentials::git_token_delete,
            gitclone::git_clone_vault,
            gitclone::git_clone_cancel,
            gitprovider::git_set_hosts,
            gitprovider::git_provider_available,
            gitprovider::git_provider_login,
            gitprovider::git_provider_cancel,
            capture_app::capture_save,
            capture_app::capture_save_link,
            capture_app::capture_note_names,
            capture_app::capture_link_title,
            capture_app::capture_hide,
            capture_app::capture_apply,
            #[cfg(desktop)]
            terminal::terminal_preset_check,
            #[cfg(desktop)]
            terminal::terminal_presets_installed,
            #[cfg(desktop)]
            terminal::terminal_open,
            #[cfg(desktop)]
            terminal::terminal_skill_check,
            #[cfg(desktop)]
            terminal::terminal_open_skill,
            #[cfg(desktop)]
            terminal::terminal_attach,
            #[cfg(desktop)]
            terminal::terminal_write,
            #[cfg(desktop)]
            terminal::terminal_resize,
            #[cfg(desktop)]
            terminal::terminal_close,
            #[cfg(desktop)]
            scripts::scripts_list,
            #[cfg(desktop)]
            skills::skills_list,
            #[cfg(desktop)]
            skills::skill_agents,
            #[cfg(desktop)]
            scripts::script_trust,
            #[cfg(desktop)]
            scripts::script_run,
            #[cfg(desktop)]
            scripts::script_stop,
            #[cfg(desktop)]
            scripts::trigger::script_trigger_offered,
            #[cfg(desktop)]
            scripts::trigger::script_trigger_run_offered,
            $($extra)*
        ]
    };
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    /// The registered commands of a source text: one entry per line of a handler list, with the
    /// prefix `desktop ` for a `#[cfg(desktop)]` one and without the `commands::<topic>::` path.
    fn entries(list: &str) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        let mut cfg = false;
        for line in list.lines() {
            let line = line.trim().trim_end_matches(',');
            if line == "#[cfg(desktop)]" {
                cfg = true;
            } else if !line.is_empty() && !line.starts_with("//") && !line.starts_with('$') {
                let line = line
                    .strip_prefix("commands::")
                    .and_then(|rest| rest.split_once("::"))
                    .map_or(line, |(_, name)| name);
                out.insert(format!("{}{line}", if cfg { "desktop " } else { "" }));
                cfg = false;
            }
        }
        out
    }

    /// The text of the bracket list that `open` starts, after the first `anchor`.
    fn list_after<'a>(source: &'a str, anchor: &str, open: &str) -> &'a str {
        let from = source.find(anchor).expect("anchor") + anchor.len();
        let rest = &source[from..];
        let start = rest.find(open).expect("list") + open.len();
        let mut depth = 1;
        for (at, c) in rest[start..].char_indices() {
            match c {
                '[' => depth += 1,
                ']' => depth -= 1,
                _ => {}
            }
            if depth == 0 {
                return &rest[start..start + at];
            }
        }
        panic!("the list does not end")
    }

    fn expected(file: &str) -> BTreeSet<String> {
        file.lines().map(str::to_string).collect()
    }

    /// The common list of the macro plus the extra commands of the debug and mobile build.
    fn registered() -> (BTreeSet<String>, BTreeSet<String>) {
        let common = entries(list_after(
            include_str!("mod.rs"),
            "macro_rules! command_handler",
            "generate_handler![",
        ));
        let extra = entries(list_after(
            include_str!("../lib.rs"),
            "#[cfg(any(debug_assertions, mobile))]\n    let builder = builder.invoke_handler(",
            "command_handler![",
        ));
        let debug = common.union(&extra).cloned().collect();
        (debug, common)
    }

    #[test]
    fn every_build_registers_the_commands_it_registered_before_the_split() {
        let (debug, release) = registered();
        assert_eq!(debug, expected(include_str!("handlers.debug.txt")));
        assert_eq!(release, expected(include_str!("handlers.release.txt")));
    }

    #[test]
    fn the_release_commands_are_a_subset_of_the_debug_commands() {
        let (debug, release) = registered();
        assert!(release.is_subset(&debug));
    }

    fn command_functions(dir: &Path, out: &mut BTreeSet<String>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                command_functions(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                let mut pending = false;
                for line in text.lines().map(str::trim) {
                    if line == "#[tauri::command]" {
                        pending = true;
                    } else if pending && line.contains("fn ") {
                        let after = line.split("fn ").nth(1).unwrap();
                        out.insert(after.split(['(', '<']).next().unwrap().to_string());
                        pending = false;
                    }
                }
            }
        }
    }

    #[test]
    fn a_command_function_is_registered_in_the_debug_build() {
        let mut functions = BTreeSet::new();
        command_functions(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut functions,
        );
        let (debug, _) = registered();
        let names: BTreeSet<&str> = debug
            .iter()
            .map(|e| e.rsplit(['/', ' ', ':']).next().unwrap())
            .collect();
        let missing: Vec<_> = functions
            .iter()
            .filter(|f| !names.contains(f.as_str()))
            .collect();
        assert!(missing.is_empty(), "not registered: {missing:?}");
    }
}
