//! A rename that changes only upper and lower case, with `core.ignorecase` (#1843).

use super::*;

/// The paths of the files in the tree of `HEAD`.
fn head_files(dir: &Path) -> Vec<String> {
    let repo = git2::Repository::open(dir).unwrap();
    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    let mut files = Vec::new();
    tree.walk(git2::TreeWalkMode::PreOrder, |root, entry| {
        if entry.kind() == Some(git2::ObjectType::Blob) {
            files.push(format!("{root}{}", entry.name().unwrap()));
        }
        git2::TreeWalkResult::Ok
    })
    .unwrap();
    files.sort();
    files
}

/// The paths of the files of the working folder, without `.git`.
fn disk_files(dir: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, files: &mut Vec<String>) {
        for entry in fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            if entry.file_name() == ".git" {
                continue;
            }
            if entry.file_type().unwrap().is_dir() {
                walk(root, &entry.path(), files);
            } else {
                let rel = entry.path().strip_prefix(root).unwrap().to_owned();
                files.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    let mut files = Vec::new();
    walk(dir, dir, &mut files);
    files.sort();
    files
}

/// A repository with `core.ignorecase=true`, the default of Git on macOS and Windows, whose one
/// commit holds `files`.
fn ignorecase_repo(name: &str, files: &[&str]) -> (crate::test_dir::TestDir, Git2Backend) {
    let dir = temp(name);
    let repo = git2::Repository::init(&dir).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Config Author").unwrap();
    config.set_str("user.email", "config@example.com").unwrap();
    config.set_bool("core.ignorecase", true).unwrap();
    for file in files {
        fs::create_dir_all(dir.join(file).parent().unwrap()).unwrap();
        fs::write(dir.join(file), file).unwrap();
    }
    let backend = Git2Backend::open(&dir).unwrap();
    backend.commit(Some("init"), None).unwrap();
    (dir, backend)
}

fn rename_in_nixe(dir: &Path, from: &str, to: &str) -> Option<Operation> {
    crate::vault::ops::rename_operation(dir, &dir.join(from), &dir.join(to), None, |_| None)
        .unwrap()
        .operation
}

#[test]
fn a_case_only_rename_of_a_note_is_committed_and_undone_with_ignorecase() {
    let (dir, _backend) = ignorecase_repo("op-case-note", &["a.md", "b.md"]);
    assert!(rename_in_nixe(&dir, "a.md", "A.md").is_some());
    assert_eq!(head_files(&dir), ["A.md", "b.md"]);
    assert_eq!(changes_of(&dir), []);
    undo_operation(&dir, None, None).unwrap();
    assert_eq!(head_files(&dir), ["a.md", "b.md"]);
    assert_eq!(disk_files(&dir), ["a.md", "b.md"]);
}

#[test]
fn a_case_only_rename_of_a_folder_is_committed_and_undone_with_ignorecase() {
    let files = ["notes/deep/c.md", "notes/x.md", "other.md"];
    let (dir, _backend) = ignorecase_repo("op-case-folder", &files);
    assert!(rename_in_nixe(&dir, "notes", "Notes").is_some());
    let renamed = ["Notes/deep/c.md", "Notes/x.md", "other.md"];
    assert_eq!(head_files(&dir), renamed);
    undo_operation(&dir, None, None).unwrap();
    assert_eq!(head_files(&dir), files);
    assert_eq!(disk_files(&dir), files);
}

#[test]
fn a_case_only_folder_rename_keeps_a_tracked_file_that_git_ignores() {
    let (dir, backend) = ignorecase_repo("op-case-ignored", &["notes/kept.log", "notes/x.md"]);
    fs::write(dir.join(".gitignore"), "*.log\n").unwrap();
    backend.commit(Some("ignore logs"), None).unwrap();
    rename_in_nixe(&dir, "notes", "Notes").unwrap();
    assert_eq!(
        head_files(&dir),
        [".gitignore", "Notes/kept.log", "Notes/x.md"]
    );
}

#[test]
fn tracked_folders_that_differ_in_case_only_are_not_taken_for_a_rename() {
    // As a case-sensitive device commits them; a case-insensitive one has one folder for both.
    let (dir, backend) = ignorecase_repo("op-case-both", &["Dir/y.md"]);
    let repo = &backend.repo;
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    let mut root = repo.treebuilder(Some(&head.tree().unwrap())).unwrap();
    let mut folder = repo.treebuilder(None).unwrap();
    folder
        .insert("x.md", repo.blob(b"x").unwrap(), 0o100644)
        .unwrap();
    root.insert("dir", folder.write().unwrap(), 0o040000)
        .unwrap();
    let tree = repo.find_tree(root.write().unwrap()).unwrap();
    let sig = repo.signature().unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "both", &tree, &[&head])
        .unwrap();
    let mut index = repo.index().unwrap();
    index.read_tree(&tree).unwrap();
    index.write().unwrap();
    fs::write(dir.join("Dir/x.md"), "x").unwrap();
    fs::write(dir.join("b.md"), "b").unwrap();
    Git2Backend::open(&dir)
        .unwrap()
        .commit(Some("add b"), None)
        .unwrap();
    assert_eq!(head_files(&dir), ["Dir/y.md", "b.md", "dir/x.md"]);
}

#[test]
fn a_case_only_folder_rename_keeps_a_recorded_submodule() {
    let (dir, backend) = ignorecase_repo("op-case-submodule", &["notes/x.md"]);
    let inner = crate::git::test_support::nested_repo(&dir, "notes/sub");
    let commit = inner.head().unwrap().peel_to_commit().unwrap().id();
    let repo = &backend.repo;
    let mut index = repo.index().unwrap();
    let mut entry = index.get_path(Path::new("notes/x.md"), 0).unwrap();
    entry.path = b"notes/sub".to_vec();
    entry.mode = 0o160000;
    entry.id = commit;
    index.add(&entry).unwrap();
    index.write().unwrap();
    backend.commit(Some("add submodule"), None).unwrap();
    rename_in_nixe(&dir, "notes", "Notes").unwrap();
    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    assert_eq!(tree.get_path(Path::new("Notes/sub")).unwrap().id(), commit);
    assert!(tree.get_path(Path::new("notes")).is_err());
}
