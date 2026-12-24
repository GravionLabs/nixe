//! Collections of the Links view (#681): the sub folders of the links folder. Their colors are
//! stored in `.nixe/config.json` (`vault::config`). A deleted collection that is not empty is
//! dissolved: everything in it moves into its parent, in one operation, and the folder goes.

use crate::command_error::{blocking, CommandError};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use super::clip_impl::archive_dir;
use super::{ARCHIVE_DIR, DEFAULT_FOLDER};
use crate::vault::config::{self, Config};
use crate::vault::relink;
use crate::{git, index, write};

/// Files that a file manager leaves behind: they do not count and go with the folder.
const JUNK: &[&str] = &[".DS_Store"];

/// What deleting a collection would meet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Contents {
    /// Nothing is in it, apart from an empty `.archive/`.
    pub empty: bool,
    /// The names that the parent folder has already; with one of them nothing can move.
    pub clashes: Vec<String>,
}

/// An entry that moved; both paths relative to the vault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Moved {
    pub from: String,
    pub to: String,
}

struct Collection {
    /// Canonical.
    root: PathBuf,
    /// The collection and its parent, relative to the vault.
    folder: String,
    parent: String,
}

fn locate(root: &Path, collection: &str) -> Result<Collection, String> {
    let refused = || format!("{collection} is no collection");
    let collection = collection.trim_matches('/');
    let plain = !collection.is_empty()
        && collection
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.') && !part.contains('\\'));
    if !plain {
        return Err(refused());
    }
    let links = Config::load(root)
        .links_folder()
        .unwrap_or_else(|| DEFAULT_FOLDER.to_string());
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let folder = format!("{links}/{collection}");
    let path = root.join(&folder);
    let real = fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir());
    // A link on the way may not lead out of the links folder.
    let inside = dunce::canonicalize(&path)
        .ok()
        .zip(dunce::canonicalize(root.join(&links)).ok())
        .is_some_and(|(p, links)| p != links && p.starts_with(&links) && links.starts_with(&root));
    if !real || !inside {
        return Err(refused());
    }
    let parent = folder
        .rsplit_once('/')
        .map_or("", |(dir, _)| dir)
        .to_string();
    Ok(Collection {
        root,
        folder,
        parent,
    })
}

fn names(dir: &Path) -> Result<Vec<String>, String> {
    let mut names = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
        names.push(entry.file_name().to_string_lossy().into_owned());
    }
    names.sort();
    Ok(names)
}

fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

impl Collection {
    /// What has to move, relative to the collection: its entries, those of `.archive/` one by one.
    fn items(&self) -> Result<Vec<String>, String> {
        let dir = self.root.join(&self.folder);
        let mut items = Vec::new();
        for name in names(&dir)? {
            if JUNK.contains(&name.as_str()) {
                continue;
            }
            if name == ARCHIVE_DIR && is_real_dir(&dir.join(&name)) {
                items.extend(
                    names(&dir.join(&name))?
                        .into_iter()
                        .filter(|file| !JUNK.contains(&file.as_str()))
                        .map(|file| format!("{ARCHIVE_DIR}/{file}")),
                );
            } else {
                items.push(name);
            }
        }
        Ok(items)
    }

    /// The items whose name the parent has, also in another case.
    fn clashes(&self, items: &[String]) -> Result<Vec<String>, String> {
        let parent = self.root.join(&self.parent);
        let lower = |dir: &Path| -> Result<HashSet<String>, String> {
            Ok(names(dir)?.iter().map(|n| n.to_lowercase()).collect())
        };
        let taken = lower(&parent)?;
        let archive = parent.join(ARCHIVE_DIR);
        let archived = if is_real_dir(&archive) {
            Some(lower(&archive)?)
        } else {
            None
        };
        let prefix = format!("{ARCHIVE_DIR}/");
        let mut clashes = Vec::new();
        for item in items {
            let clash = match item.strip_prefix(&prefix) {
                Some(file) => match &archived {
                    Some(archived) => archived.contains(&file.to_lowercase()),
                    // Something else has the name of the archive folder.
                    None => taken.contains(ARCHIVE_DIR),
                },
                None => taken.contains(&item.to_lowercase()),
            };
            if clash {
                clashes.push(item.clone());
            }
        }
        Ok(clashes)
    }

    /// Removes the folder once only an empty `.archive/` and junk are left.
    fn remove(&self) -> Result<(), String> {
        let dir = self.root.join(&self.folder);
        for folder in [dir.join(ARCHIVE_DIR), dir] {
            if !is_real_dir(&folder) {
                continue;
            }
            for junk in JUNK {
                let _ = fs::remove_file(folder.join(junk));
            }
            fs::remove_dir(&folder)
                .map_err(|e| format!("moved, but {} stayed: {e}", self.folder))?;
        }
        Ok(())
    }
}

/// Whether the collection is empty, and what stands in the way of moving its content.
pub fn contents(root: &Path, collection: &str) -> Result<Contents, String> {
    let found = locate(root, collection)?;
    let items = found.items()?;
    Ok(Contents {
        empty: items.is_empty(),
        clashes: found.clashes(&items)?,
    })
}

/// Moves everything in the collection into its parent, rewrites the links to the moved files,
/// lets roles and colors follow and removes the folder. Nothing moves when a name is taken.
pub fn dissolve(
    root: &Path,
    collection: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Moved>, String> {
    let found = locate(root, collection)?;
    let Collection {
        root,
        folder,
        parent,
    } = &found;
    let items = found.items()?;
    let clashes = found.clashes(&items)?;
    if !clashes.is_empty() {
        return Err(format!(
            "Not moved: {} already in {parent}",
            clashes.join(", ")
        ));
    }
    let moved: Vec<Moved> = items
        .iter()
        .map(|item| Moved {
            from: format!("{folder}/{item}"),
            to: format!("{parent}/{item}"),
        })
        .collect();

    // The links are planned for all files at once, before anything moves.
    let files = crate::vault::list_vault_files(root);
    let prefix = format!("{folder}/");
    let moves: Vec<relink::Move> = files
        .iter()
        .filter_map(|file| {
            let rest = file.strip_prefix(&prefix)?;
            Some(relink::Move {
                from: file.clone(),
                to: format!("{parent}/{rest}"),
            })
        })
        .collect();
    let targets: Vec<String> = moves.iter().map(|m| m.from.clone()).collect();
    let candidates = if targets.is_empty() {
        Vec::new()
    } else {
        referrers(&targets).unwrap_or_else(|| files.clone())
    };
    let rewrites = relink::plan(
        &files,
        &moves,
        relink::link_format(root),
        &candidates,
        |path| String::from_utf8(fs::read(root.join(path)).ok()?).ok(),
    );

    if items.iter().any(|item| item.starts_with(ARCHIVE_DIR)) {
        // Ignored by Git before the first file arrives.
        archive_dir(root, &root.join(parent).join("note.md"))?;
    }
    for (done, entry) in moved.iter().enumerate() {
        if let Err(e) = fs::rename(root.join(&entry.from), root.join(&entry.to)) {
            for back in moved[..done].iter().rev() {
                if let Err(e) = fs::rename(root.join(&back.to), root.join(&back.from)) {
                    log::warn!("{} was not moved back: {e}", back.to);
                }
            }
            return Err(format!("{}: {e}; nothing was moved", entry.from));
        }
    }
    let mut failed = Vec::new();
    for rewrite in rewrites {
        if let Err(e) = write::write_text_file(root, &root.join(&rewrite.to), &rewrite.content) {
            failed.push(e);
        }
    }
    for entry in &moved {
        if let Err(e) = config::rename_roles(root, &entry.from, &entry.to) {
            failed.push(e);
        }
    }
    if let Err(e) = config::forget_link_colors(root, folder) {
        failed.push(e);
    }
    found.remove()?;
    // A configuration that cannot be written fails for every entry with the same text.
    failed.dedup();
    if failed.is_empty() {
        Ok(moved)
    } else {
        Err(format!(
            "moved, but not everything could follow: {}",
            failed.join("; ")
        ))
    }
}

/// The colors of the collections of the open vault, by path below the links folder.
#[tauri::command]
pub fn link_colors(
    state: State<'_, crate::AppState>,
) -> Result<BTreeMap<String, String>, CommandError> {
    Ok(Config::load(&crate::commands::files::vault_root_of(&state)?).link_colors())
}

/// [`config::set_link_color`] in the open vault; returns the colors afterwards.
#[tauri::command]
pub fn set_link_color(
    state: State<'_, crate::AppState>,
    collection: String,
    color: Option<String>,
) -> Result<BTreeMap<String, String>, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    config::set_link_color(&root, &collection, color.as_deref())?;
    Ok(Config::load(&root).link_colors())
}

/// What `export_links` wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ExportedLinks {
    pub links: usize,
    pub skipped: usize,
}

/// `nixe export-links` for the app: the link notes of the open vault, or of one collection, as a
/// bookmark file at `file`.
#[tauri::command]
pub fn export_links(
    state: State<'_, crate::AppState>,
    index: State<'_, index::commands::IndexState>,
    access: State<'_, crate::access::Access>,
    file: String,
    collection: Option<String>,
) -> Result<ExportedLinks, CommandError> {
    access.may_export_to(Path::new(&file))?;
    let root = crate::commands::files::vault_root_of(&state)?;
    let conn = index.conn()?;
    let exported =
        super::export::write_file(&conn, &root, Path::new(&file), collection.as_deref())?;
    Ok(ExportedLinks {
        links: exported.links,
        skipped: exported.skipped,
    })
}

/// [`contents`] in the open vault.
#[tauri::command]
pub fn collection_contents(
    state: State<'_, crate::AppState>,
    collection: String,
) -> Result<Contents, CommandError> {
    (contents(&crate::commands::files::vault_root_of(&state)?, &collection))
        .map_err(CommandError::from)
}

/// [`dissolve`] in the open vault, on the blocking pool (it may wait for the vault lock); in a Git
/// vault one commit that Undo takes back.
#[tauri::command]
pub async fn dissolve_collection(
    app: tauri::AppHandle,
    state: State<'_, crate::AppState>,
    collection: String,
    name: Option<String>,
    email: Option<String>,
) -> Result<Vec<Moved>, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let fallback = crate::commands::vault_git::identity_of(name, email);
    let referrers = crate::commands::files::referrers_of(app);
    blocking(move || dissolve_in_git(&root, &collection, fallback.as_ref(), referrers)).await
}

/// [`dissolve`] as one operation: in a Git vault one commit that Undo takes back.
fn dissolve_in_git(
    root: &Path,
    collection: &str,
    fallback: Option<&git::Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Moved>, String> {
    let found = locate(root, collection)?;
    // With a clash nothing moves.
    if found.clashes(&found.items()?)?.is_empty() {
        super::ignore_moved_archives(&found.root, &found.folder, &found.parent)?;
    }
    crate::vault::ops::commit_around(
        root,
        "delete",
        fallback,
        || dissolve(root, collection, referrers),
        |moved| {
            (
                "delete",
                format!(
                    "delete: collection {collection}, {} entries moved into its parent",
                    moved.len()
                ),
            )
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn vault(files: &[(&str, &str)]) -> TestDir {
        let root = TestDir::nested("nixe-collections-", "vault");
        for (name, text) in files {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        root
    }

    fn read(root: &Path, path: &str) -> String {
        fs::read_to_string(root.join(path)).unwrap()
    }

    #[test]
    fn a_folder_with_an_empty_archive_is_empty() {
        let root = vault(&[("Links/A/.DS_Store", "")]);
        fs::create_dir_all(root.join("Links/A/.archive")).unwrap();
        assert_eq!(
            contents(&root, "A").unwrap(),
            Contents {
                empty: true,
                clashes: Vec::new()
            }
        );
        fs::create_dir_all(root.join("Links/A/Sub")).unwrap();
        assert!(!contents(&root, "A").unwrap().empty);
    }

    #[test]
    fn only_a_folder_below_the_links_folder_is_a_collection() {
        let root = vault(&[("Links/A/x.md", ""), ("Notes/y.md", "")]);
        for name in [
            "", "..", "A/..", "../Notes", ".archive", "Missing", "A/x.md",
        ] {
            assert!(contents(&root, name).is_err(), "{name}");
            assert!(dissolve(&root, name, |_| None).is_err(), "{name}");
        }
        assert!(root.join("Notes/y.md").is_file());
    }

    #[test]
    fn the_links_folder_of_the_role_holds_the_collections() {
        let root = vault(&[
            (".nixe/config.json", r#"{"folders":{"links":"Web"}}"#),
            ("Web/A/x.md", ""),
        ]);
        dissolve(&root, "A", |_| None).unwrap();
        assert!(root.join("Web/x.md").is_file());
        assert!(!root.join("Web/A").exists());
    }

    #[test]
    fn everything_moves_into_the_parent_and_the_links_follow() {
        let root = vault(&[
            ("Links/Top/A/One.md", "[[Links/Top/A/Sub/Two]]"),
            ("Links/Top/A/Sub/Two.md", ""),
            ("Links/Top/A/Sub/.archive/Two.html", "sub"),
            ("Links/Top/A/image.png", "png"),
            ("Links/Top/A/.hidden", ""),
            ("Links/Top/A/.archive/One.html", "one"),
            ("Links/Top/.archive/Other.html", "other"),
            (
                "Home.md",
                "[[Links/Top/A/One|one]] [two](Links/Top/A/Sub/Two.md)",
            ),
        ]);
        let moved = dissolve(&root, "Top/A", |_| None).unwrap();
        assert_eq!(moved.len(), 5);
        assert!(!root.join("Links/Top/A").exists());
        assert_eq!(read(&root, "Links/Top/.archive/One.html"), "one");
        assert_eq!(read(&root, "Links/Top/.archive/Other.html"), "other");
        assert_eq!(read(&root, "Links/Top/Sub/.archive/Two.html"), "sub");
        assert!(root.join("Links/Top/image.png").is_file());
        assert!(root.join("Links/Top/.hidden").is_file());
        assert_eq!(read(&root, "Links/Top/One.md"), "[[Two]]");
        assert_eq!(read(&root, "Home.md"), "[[One|one]] [two](Two.md)");
        assert!(read(&root, ".gitignore").contains("Links/Top/.archive/"));
    }

    #[test]
    fn the_colors_of_the_sub_collections_follow_and_that_of_the_collection_goes() {
        let root = vault(&[
            (
                ".nixe/config.json",
                r#"{"links":{"colors":{"A":"red","A/Sub":"blue","B":"teal"}}}"#,
            ),
            ("Links/A/Sub/x.md", ""),
        ]);
        dissolve(&root, "A", |_| None).unwrap();
        let colors: Vec<_> = Config::load(&root).link_colors().into_iter().collect();
        assert_eq!(
            colors,
            [
                ("B".to_string(), "teal".to_string()),
                ("Sub".to_string(), "blue".to_string())
            ]
        );
    }

    #[test]
    fn a_newer_configuration_is_not_written_and_is_reported_once() {
        let config = r#"{"schemaVersion":3,"links":{"colors":{"A":"red"}}}"#;
        let root = vault(&[
            (".nixe/config.json", config),
            ("Links/A/x.md", ""),
            ("Links/A/y.md", ""),
        ]);
        let error = dissolve(&root, "A", |_| None).unwrap_err();
        assert_eq!(error.matches("newer schemaVersion").count(), 1, "{error}");
        assert!(root.join("Links/x.md").is_file());
        assert_eq!(read(&root, ".nixe/config.json"), config);
    }

    /// A Git vault whose archive folders are ignored by their path, as clipping leaves them.
    fn git_vault(files: &[(&str, &str)]) -> TestDir {
        let root = vault(files);
        let repo = git2::Repository::init(&root).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "T").unwrap();
        config.set_str("user.email", "t@example.com").unwrap();
        for (name, _) in files {
            if let Some((folder, _)) = name.split_once("/.archive/") {
                git::gitignore_ensure(&root, &format!("{folder}/.archive/")).unwrap();
            }
        }
        git::vault_commit(&root, Some("init"), None).unwrap();
        root
    }

    /// The paths below an `.archive/` folder in the tree of any commit.
    fn committed_archives(root: &Path) -> Vec<String> {
        let repo = git2::Repository::open(root).unwrap();
        let mut walk = repo.revwalk().unwrap();
        walk.push_head().unwrap();
        let mut found = Vec::new();
        for id in walk {
            let tree = repo.find_commit(id.unwrap()).unwrap().tree().unwrap();
            tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
                if dir.contains(".archive/") {
                    found.push(format!("{dir}{}", entry.name().unwrap()));
                }
                git2::TreeWalkResult::Ok
            })
            .unwrap();
        }
        found
    }

    #[test]
    fn archives_of_a_dissolved_collection_stay_ignored_through_undo() {
        let root = git_vault(&[
            ("Links/A/One.md", "one"),
            ("Links/A/.archive/One.html", "own"),
            ("Links/A/Sub/Two.md", "two"),
            ("Links/A/Sub/.archive/Two.html", "sub"),
            ("Links/A/Sub/Deep [x]/.archive/Three.html", "deep"),
        ]);
        dissolve_in_git(&root, "A", None, |_| None).unwrap();
        assert_eq!(read(&root, "Links/Sub/.archive/Two.html"), "sub");
        assert_eq!(committed_archives(&root), Vec::<String>::new());

        git::undo_operation(&root, None).unwrap();
        assert!(root.join("Links/A/Sub/Two.md").is_file());
        // The ignored files do not move back; they are neither lost nor committed later.
        git::vault_commit(&root, Some("later"), None).ok();
        assert_eq!(read(&root, "Links/.archive/One.html"), "own");
        assert_eq!(read(&root, "Links/Sub/.archive/Two.html"), "sub");
        assert_eq!(
            read(&root, "Links/Sub/Deep [x]/.archive/Three.html"),
            "deep"
        );
        assert_eq!(committed_archives(&root), Vec::<String>::new());
    }

    #[test]
    fn archives_of_a_renamed_or_moved_folder_stay_ignored_through_undo() {
        for to in ["Links/B", "Links/Other/A", "Links/[old] A"] {
            let root = git_vault(&[
                ("Links/Other/x.md", ""),
                ("Links/A/One.md", "one"),
                ("Links/A/.archive/One.html", "own"),
                ("Links/A/Sub/.archive/Two.html", "sub"),
            ]);
            let archived = |folder: &str| {
                [
                    read(&root, &format!("{folder}/.archive/One.html")),
                    read(&root, &format!("{folder}/Sub/.archive/Two.html")),
                ]
            };
            crate::vault::ops::rename(&root, &root.join("Links/A"), &root.join(to), None, |_| None)
                .unwrap();
            assert_eq!(archived(to), ["own", "sub"], "{to}");
            assert_eq!(committed_archives(&root), Vec::<String>::new(), "{to}");

            git::undo_operation(&root, None).unwrap();
            assert!(root.join("Links/A/One.md").is_file(), "{to}");
            git::vault_commit(&root, Some("later"), None).ok();
            // Undo moves the ignored files back with their notes (#1839).
            assert_eq!(archived("Links/A"), ["own", "sub"], "{to}");
            assert_eq!(committed_archives(&root), Vec::<String>::new(), "{to}");
        }
    }

    #[test]
    fn a_taken_name_moves_nothing_and_is_named() {
        let root = vault(&[
            ("Links/A/One.md", "a"),
            ("Links/A/Sub/x.md", ""),
            ("Links/A/file.pdf", ""),
            ("Links/A/free.md", ""),
            ("Links/A/.archive/One.html", ""),
            ("Links/one.md", "parent"),
            ("Links/Sub/y.md", ""),
            ("Links/file.pdf", ""),
            ("Links/.archive/One.html", ""),
        ]);
        let clashes = [".archive/One.html", "One.md", "Sub", "file.pdf"];
        assert_eq!(contents(&root, "A").unwrap().clashes, clashes);
        let error = dissolve(&root, "A", |_| None).unwrap_err();
        for name in clashes {
            assert!(error.contains(name), "{error}");
        }
        assert_eq!(read(&root, "Links/A/One.md"), "a");
        assert_eq!(read(&root, "Links/one.md"), "parent");
        assert!(root.join("Links/A/free.md").is_file());
        assert!(!root.join("Links/free.md").exists());
    }

    #[test]
    fn a_sub_folder_with_the_name_of_the_collection_is_a_clash() {
        let root = vault(&[("Links/A/A/x.md", "")]);
        assert_eq!(contents(&root, "A").unwrap().clashes, ["A"]);
    }
}
