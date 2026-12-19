//! Structural operations as one Git commit each (#241): rename, move, delete, merge and
//! extract. In a Git vault the open changes are committed first, then the operation runs and
//! its changes are committed with a message that names it, so `git revert` undoes exactly it.
//! Without Git the operation just runs.

use std::path::Path;

use super::{config, relink};
use crate::git::{self, Identity};
use crate::links;

/// `path` relative to the vault root with forward slashes, as it appears in a commit message.
pub fn display(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// `, links in N notes` for N > 0.
pub fn links_suffix(notes: usize) -> String {
    match notes {
        0 => String::new(),
        1 => ", links in 1 note".into(),
        n => format!(", links in {n} notes"),
    }
}

/// `rename` when the folder stays, `move` when the note changes its folder.
pub fn rename_kind(from: &str, to: &str) -> &'static str {
    let dir = |p: &str| p.rsplit_once('/').map(|(d, _)| d.to_owned());
    if dir(from) == dir(to) {
        "rename"
    } else {
        "move"
    }
}

/// Runs `op` between a checkpoint and the commit of the operation. `describe` returns the kind
/// (`rename`, ...) and the first line of the message from the result of `op`. The whole of it
/// runs under the lock of the vault (#1588), so no sync commits half of the operation.
pub fn commit_around<T>(
    root: &Path,
    reason: &str,
    fallback: Option<&Identity>,
    op: impl FnOnce() -> Result<T, String>,
    describe: impl FnOnce(&T) -> (&'static str, String),
) -> Result<T, String> {
    git::lock::locked(root, || {
        let git = git::checkpoint(root, reason, fallback)?;
        let done = op()?;
        if git {
            let (kind, summary) = describe(&done);
            // The operation is done: a failing commit must not hide it from the UI.
            if let Err(e) = git::commit_operation(root, kind, &summary, fallback) {
                log::warn!("the commit of the {kind} failed: {e}");
            }
        }
        Ok(done)
    })
}

/// Renames or moves a file or folder and rewrites the links to it, as one operation (#241).
/// The roles of `.nixe/config.json` follow in the same operation, so the commit (and its undo)
/// holds both.
pub fn rename(
    root: &Path,
    from: &Path,
    to: &Path,
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<relink::Change>, String> {
    let (rel_from, rel_to) = (display(root, from), display(root, to));
    let kind = rename_kind(&rel_from, &rel_to);
    // Not for paths outside the vault or into itself, which the rename refuses.
    let inside = from.starts_with(root) && to.starts_with(root);
    if inside && from != root && !to.starts_with(from) {
        links::ignore_moved_archives(root, &rel_from, &rel_to)?;
    }
    commit_around(
        root,
        kind,
        fallback,
        || {
            let changes = relink::rename_with_links(root, from, to, referrers)?;
            if let Err(e) = config::rename_roles(root, &rel_from, &rel_to) {
                return Err(format!(
                    "renamed, but the folder roles could not follow: {e}"
                ));
            }
            Ok(changes)
        },
        |changes| {
            (
                kind,
                format!(
                    "{kind}: {rel_from} -> {rel_to}{}",
                    links_suffix(changes.len())
                ),
            )
        },
    )
}

/// The error of [`rename_role_folder`] when the target folder exists already; the app then offers
/// to map the role to it without a rename.
pub const TARGET_EXISTS: &str = "target-exists";

/// Changes the folder of the role `role` to `to` (vault-relative) by renaming the folder, with
/// the existing [`rename`]: the roles below it and the links follow, and in a Git vault it is one
/// operation. `from` is the folder to rename; without it the folder the role points to now (the
/// JSON editor has changed the role already, so it passes the old one). Refused, with nothing
/// changed, when `to` exists already (error `target-exists: <to>`) or `from` is missing.
pub fn rename_role_folder(
    root: &Path,
    role: &str,
    to: &str,
    from: Option<&str>,
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<relink::Change>, String> {
    let clean = |p: &str| p.trim().trim_matches('/').to_owned();
    let to = clean(to);
    let safe = |p: &str| {
        !p.is_empty()
            && !p.starts_with(".nixe")
            && p.split('/').all(|c| !c.is_empty() && c != "." && c != "..")
            && !p.contains('\\')
            && !p.contains(':')
    };
    if !safe(&to) {
        return Err(format!("`{to}` is not a folder of the vault"));
    }
    let from = match from {
        Some(f) => clean(f),
        None => config::Config::load(root)
            .role_folder(role)
            .ok_or_else(|| format!("the role `{role}` has no folder"))?,
    };
    if !safe(&from) || !root.join(&from).is_dir() {
        return Err(format!("the folder `{from}` does not exist"));
    }
    if from == to {
        return Ok(Vec::new());
    }
    if root.join(&to).exists() && !from.eq_ignore_ascii_case(&to) {
        return Err(format!("{TARGET_EXISTS}: {to}"));
    }
    rename(
        root,
        &root.join(&from),
        &root.join(&to),
        fallback,
        referrers,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn repo(name: &str) -> TestDir {
        let dir = TestDir::new(&format!("nixe-ops-{name}-"));
        let r = git2::Repository::init(&dir).unwrap();
        let mut cfg = r.config().unwrap();
        cfg.set_str("user.name", "T").unwrap();
        cfg.set_str("user.email", "t@example.com").unwrap();
        dir
    }

    fn rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
        commit_around(
            root,
            "rename",
            None,
            || fs::rename(root.join(from), root.join(to)).map_err(|e| e.to_string()),
            |_| ("rename", format!("rename: {from} -> {to}")),
        )
    }

    fn log(root: &Path) -> Vec<String> {
        let r = git2::Repository::open(root).unwrap();
        let mut walk = r.revwalk().unwrap();
        walk.push_head().unwrap();
        walk.map(|o| {
            r.find_commit(o.unwrap())
                .unwrap()
                .summary()
                .unwrap()
                .unwrap_or("")
                .to_owned()
        })
        .collect()
    }

    #[test]
    fn formats_names_and_kinds() {
        let root = Path::new("/v");
        assert_eq!(display(root, Path::new("/v/a/b.md")), "a/b.md");
        assert_eq!(links_suffix(0), "");
        assert_eq!(links_suffix(1), ", links in 1 note");
        assert_eq!(links_suffix(9), ", links in 9 notes");
        assert_eq!(rename_kind("a/x.md", "a/y.md"), "rename");
        assert_eq!(rename_kind("a/x.md", "b/x.md"), "move");
        assert_eq!(rename_kind("x.md", "b/x.md"), "move");
    }

    #[test]
    fn an_operation_is_one_commit_after_the_open_edits() {
        let root = repo("commit");
        fs::write(root.join("a.md"), "one").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        fs::write(root.join("a.md"), "edited").unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        assert_eq!(
            log(&root),
            ["rename: a.md -> b.md", "checkpoint before rename", "init"]
        );
        let op = git::last_operation(&root).unwrap().unwrap();
        assert_eq!(op.kind, "rename");
        assert_eq!(op.message, "rename: a.md -> b.md");
        // The operation commit holds only the rename.
        let r = git2::Repository::open(&root).unwrap();
        let c = r.head().unwrap().peel_to_commit().unwrap();
        let diff = r
            .diff_tree_to_tree(
                Some(&c.parent(0).unwrap().tree().unwrap()),
                Some(&c.tree().unwrap()),
                None,
            )
            .unwrap();
        assert_eq!(diff.deltas().len(), 2);
    }

    #[test]
    fn undo_reverts_the_operation_also_after_later_edits() {
        let root = repo("undo");
        fs::write(root.join("a.md"), "one").unwrap();
        fs::write(root.join("c.md"), "other").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        fs::write(root.join("c.md"), "other, edited").unwrap();
        let undone = git::undo_operation(&root, None).unwrap();
        assert_eq!(undone.message, "rename: a.md -> b.md");
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "one");
        assert!(!root.join("b.md").exists());
        assert_eq!(
            fs::read_to_string(root.join("c.md")).unwrap(),
            "other, edited"
        );
        assert!(git::vault_status(&root)
            .unwrap()
            .unwrap()
            .changes
            .is_empty());
        // Undone once: nothing left to undo.
        assert!(git::last_operation(&root).unwrap().is_none());
        assert!(git::undo_operation(&root, None).is_err());
    }

    #[test]
    fn a_conflicting_undo_is_refused_and_changes_nothing() {
        let root = repo("conflict");
        fs::write(root.join("a.md"), "one").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        // A new note takes the old name: the revert would restore a.md over it.
        fs::write(root.join("a.md"), "new note").unwrap();
        git::vault_commit(&root, Some("later"), None).unwrap();
        let before = log(&root);
        let err = git::undo_operation(&root, None).unwrap_err();
        assert!(err.contains("nothing was changed"), "{err}");
        assert_eq!(log(&root), before);
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "new note");
        assert!(root.join("b.md").exists());
    }

    #[test]
    fn open_edits_are_committed_before_an_undo() {
        let root = repo("dirty");
        fs::write(root.join("a.md"), "one").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        fs::write(root.join("b.md"), "edited").unwrap();
        git::undo_operation(&root, None).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "edited");
        assert!(log(&root).contains(&"checkpoint before undo".to_string()));
    }

    #[test]
    fn without_git_the_operation_just_runs() {
        let dir = TestDir::new("nixe-ops-nogit-");
        fs::write(dir.join("a.md"), "x").unwrap();
        rename(&dir, "a.md", "b.md").unwrap();
        assert!(dir.join("b.md").exists());
        assert!(!dir.join(".git").exists());
        assert!(git::last_operation(&dir).unwrap().is_none());
        assert!(git::undo_operation(&dir, None).is_err());
    }

    #[test]
    fn a_failing_operation_writes_no_commit() {
        let root = repo("fail");
        fs::write(root.join("a.md"), "one").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        assert!(rename(&root, "missing.md", "b.md").is_err());
        assert_eq!(log(&root), ["init"]);
    }

    #[test]
    fn history_entries_carry_their_operation() {
        let root = repo("history");
        fs::write(root.join("a.md"), "one").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        rename(&root, "a.md", "b.md").unwrap();
        let h = git::note_history(&root, "b.md", 0, 10).unwrap();
        assert_eq!(h[0].operation.as_deref(), Some("rename"));
        assert_eq!(h[0].message, "rename: a.md -> b.md");
        assert_eq!(h[1].operation, None);
    }

    fn role_vault(name: &str) -> TestDir {
        use crate::vault::config;
        let root = repo(name);
        fs::create_dir_all(root.join("Areas/Clip")).unwrap();
        fs::write(root.join("Areas/a.md"), "one").unwrap();
        fs::write(root.join("Areas/Clip/c.md"), "clip").unwrap();
        fs::write(root.join("n.md"), "see [[Areas/a]]").unwrap();
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(config::SOURCE),
            r#"{"folders": {"resources": "Areas", "clippings": "Areas/Clip"}}"#,
        )
        .unwrap();
        root
    }

    #[test]
    fn renaming_the_folder_of_a_role_moves_the_roles_below_it_and_the_links() {
        use crate::vault::config;
        let root = role_vault("role-rename");
        let none = |_: &[String]| Some(vec!["n.md".to_owned()]);
        rename_role_folder(&root, "resources", "Bereiche", None, None, none).unwrap();
        assert!(root.join("Bereiche/a.md").exists() && !root.join("Areas").exists());
        let cfg = config::Config::load(&root);
        assert_eq!(cfg.role_folder("resources").as_deref(), Some("Bereiche"));
        assert_eq!(
            cfg.role_folder("clippings").as_deref(),
            Some("Bereiche/Clip")
        );
        let note = fs::read_to_string(root.join("n.md")).unwrap();
        assert!(!note.contains("Areas") && note.contains("[["), "{note}");
    }

    #[test]
    fn the_folder_to_rename_can_be_given_after_the_role_changed() {
        use crate::vault::config;
        let root = role_vault("role-from");
        fs::write(
            root.join(config::SOURCE),
            r#"{"folders": {"resources": "Bereiche", "clippings": "Areas/Clip"}}"#,
        )
        .unwrap();
        rename_role_folder(&root, "resources", "Bereiche", Some("Areas"), None, |_| {
            None
        })
        .unwrap();
        assert!(root.join("Bereiche/a.md").exists());
        let cfg = config::Config::load(&root);
        assert_eq!(cfg.role_folder("resources").as_deref(), Some("Bereiche"));
        assert_eq!(
            cfg.role_folder("clippings").as_deref(),
            Some("Bereiche/Clip")
        );
    }

    #[test]
    fn a_rename_onto_an_existing_folder_is_refused_and_changes_nothing() {
        use crate::vault::config;
        let root = role_vault("role-exists");
        fs::create_dir_all(root.join("Bereiche")).unwrap();
        let before = fs::read_to_string(root.join(config::SOURCE)).unwrap();
        let err =
            rename_role_folder(&root, "resources", "Bereiche", None, None, |_| None).unwrap_err();
        assert!(err.starts_with(TARGET_EXISTS), "{err}");
        assert!(root.join("Areas/a.md").exists());
        assert_eq!(
            fs::read_to_string(root.join(config::SOURCE)).unwrap(),
            before
        );
        assert!(rename_role_folder(&root, "resources", "../x", None, None, |_| None).is_err());
        assert!(rename_role_folder(&root, "nope", "X", None, None, |_| None).is_err());
    }

    #[test]
    fn a_rename_moves_the_roles_in_the_same_commit_and_undo_restores_both() {
        use crate::vault::config;
        let root = repo("roles");
        fs::create_dir_all(root.join("In")).unwrap();
        fs::write(root.join("In/a.md"), "one").unwrap();
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(config::SOURCE),
            "{\n  \"folders\": {\"inbox\": \"In\"}\n}",
        )
        .unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        commit_around(
            &root,
            "rename",
            None,
            || {
                fs::rename(root.join("In"), root.join("Eingang")).map_err(|e| e.to_string())?;
                config::rename_roles(&root, "In", "Eingang")
            },
            |_| ("rename", "rename: In -> Eingang".into()),
        )
        .unwrap();
        assert_eq!(log(&root), ["rename: In -> Eingang", "init"]);
        assert_eq!(
            config::Config::load(&root).role_folder("inbox").as_deref(),
            Some("Eingang")
        );
        assert!(git::vault_status(&root)
            .unwrap()
            .unwrap()
            .changes
            .is_empty());
        git::undo_operation(&root, None).unwrap();
        assert!(root.join("In/a.md").exists());
        assert_eq!(
            config::Config::load(&root).role_folder("inbox").as_deref(),
            Some("In")
        );
    }
}
