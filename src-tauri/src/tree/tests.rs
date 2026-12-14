use super::*;
use crate::test_dir::TestDir;
use std::fs;

#[test]
fn lists_every_sub_folder_but_the_hidden_ones() {
    let root = TestDir::new("nixe-folders-");
    for dir in ["Recipes/Cakes", "Empty", ".archive", "Recipes/.archive"] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    fs::write(root.join("Note.md"), "").unwrap();
    assert_eq!(list_folders(&root), ["Empty", "Recipes", "Recipes/Cakes"]);
    assert!(list_folders(&root.join("missing")).is_empty());
}

#[test]
fn lists_markdown_sorted_by_order_file() {
    let root = TestDir::new("nixe-tree-");
    fs::create_dir_all(root.join("Zeta")).unwrap();
    fs::create_dir_all(root.join("Empty")).unwrap();
    fs::create_dir_all(root.join(".attachments")).unwrap();
    fs::write(root.join("Zeta/page.md"), "").unwrap();
    fs::write(root.join("Home.md"), "").unwrap();
    fs::write(root.join("Alpha.md"), "").unwrap();
    fs::write(root.join("Beta.md"), "").unwrap();
    fs::write(root.join("image.png"), "").unwrap();
    fs::write(root.join(".order"), "Home\nZeta\n").unwrap();

    let names: Vec<String> = list_dir(&root, &[], false, None)
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(names, ["Home.md", "Zeta", "Empty", "Alpha.md", "Beta.md"]);
}

#[test]
fn lists_a_folder_that_holds_no_file_at_any_depth() {
    let root = TestDir::new("nixe-tree-empty-");
    for dir in ["Untitled", "Nested/Deeper/Deepest", "DotFiles/Sub"] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    fs::create_dir_all(root.join("DotFolder/.cache")).unwrap();
    fs::write(root.join("DotFiles/.DS_Store"), "").unwrap();
    fs::write(root.join("DotFiles/Sub/.draft.md"), "").unwrap();
    fs::write(root.join("DotFolder/.cache/image.png"), "").unwrap();
    assert_eq!(
        filtered(&root, AGENT_FILES, false),
        ["DotFiles", "DotFolder", "Nested", "Untitled"]
    );
    assert_eq!(filtered(&root.join("Nested"), &[], false), ["Deeper"]);
}

#[test]
fn hides_a_folder_whose_files_are_all_left_out_unless_all_files_are_shown() {
    let root = TestDir::new("nixe-tree-left-out-");
    for dir in [
        "Agents/Empty",
        "Deep/Sub",
        "Mixed/Empty",
        "Pictures",
        "Dot/.cache",
        "Code/node_modules",
    ] {
        fs::create_dir_all(root.join(dir)).unwrap();
    }
    for file in [
        "Agents/CLAUDE.md",
        "Deep/Sub/a.png",
        "Mixed/a.png",
        "Pictures/a.png",
        "Pictures/.draft.md",
        "Code/node_modules/readme.md",
    ] {
        fs::write(root.join(file), "").unwrap();
    }
    assert_eq!(filtered(&root, AGENT_FILES, false), ["Dot"]);
    // Skipped and dot folders stay hidden even then.
    assert_eq!(
        filtered(&root, AGENT_FILES, true),
        ["Agents", "Code", "Deep", "Dot", "Mixed", "Pictures"]
    );
    assert!(filtered(&root.join("Code"), AGENT_FILES, true).is_empty());
    assert!(filtered(&root.join("Dot"), AGENT_FILES, true).is_empty());
}

#[test]
fn reports_the_modified_time_in_milliseconds() {
    let root = TestDir::new("nixe-tree-mtime-");
    fs::write(root.join("Note.md"), "").unwrap();
    let entries = list_dir(&root, &[], false, None).unwrap();
    // After 2001-09-09 in milliseconds, so not seconds and not the 0 of an unknown time.
    assert!(entries[0].modified > 1_000_000_000_000);
}

#[test]
fn lists_epub_books_and_folders_that_hold_only_books() {
    let root = TestDir::new("nixe-tree-epub-");
    fs::create_dir_all(root.join("Shelf/Sub")).unwrap();
    fs::create_dir_all(root.join("Pictures")).unwrap();
    fs::write(root.join("Shelf/Sub/Novel.EPUB"), "").unwrap();
    fs::write(root.join("Book.epub"), "").unwrap();
    fs::write(root.join("Pictures/a.png"), "").unwrap();
    let names: Vec<String> = list_dir(&root, &[], false, None)
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(names, ["Shelf", "Book.epub"]);
    let inner: Vec<String> = list_dir(&root.join("Shelf/Sub"), &[], false, None)
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(inner, ["Novel.EPUB"]);
}

#[test]
fn lists_pdfs_in_any_case_and_folders_that_hold_only_pdfs() {
    let root = TestDir::new("nixe-tree-pdf-");
    fs::create_dir_all(root.join("Papers/Sub")).unwrap();
    fs::write(root.join("Papers/Sub/Study.PDF"), "").unwrap();
    fs::write(root.join("Manual.pdf"), "").unwrap();
    fs::write(root.join(".hidden.pdf"), "").unwrap();
    assert_eq!(filtered(&root, &[], false), ["Papers", "Manual.pdf"]);
    assert_eq!(filtered(&root.join("Papers"), &[], false), ["Sub"]);
    assert_eq!(
        filtered(&root.join("Papers/Sub"), &[], false),
        ["Study.PDF"]
    );
}

#[test]
fn lists_bases_and_folders_that_hold_only_bases() {
    let root = TestDir::new("nixe-tree-base-");
    fs::create_dir_all(root.join("Tables/Sub")).unwrap();
    fs::write(root.join("Tables/Sub/Reading.BASE"), "").unwrap();
    fs::write(root.join("Library.base"), "").unwrap();
    fs::write(root.join(".hidden.base"), "").unwrap();
    let names = |dir: &Path| -> Vec<String> {
        list_dir(dir, &[], false, None)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect()
    };
    assert_eq!(names(&root), ["Tables", "Library.base"]);
    assert_eq!(names(&root.join("Tables")), ["Sub"]);
    assert_eq!(names(&root.join("Tables/Sub")), ["Reading.BASE"]);
}

const AGENT_FILES: &[&str] = &["CLAUDE.md", "AGENTS.md", "GEMINI.md"];

fn filtered(dir: &Path, hidden: &[&str], show_all: bool) -> Vec<String> {
    let hidden: Vec<String> = hidden.iter().map(|p| p.to_string()).collect();
    list_dir(dir, &hidden, show_all, None)
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect()
}

fn agent_vault() -> TestDir {
    let root = TestDir::new("nixe-tree-hidden-");
    fs::create_dir_all(root.join("Project/Sub")).unwrap();
    fs::create_dir_all(root.join("Agents")).unwrap();
    for file in [
        "Home.md",
        "CLAUDE.md",
        "AGENTS.md",
        "Project/Plan.md",
        "Project/GEMINI.md",
        "Project/Sub/CLAUDE.md",
        "Agents/AGENTS.md",
    ] {
        fs::write(root.join(file), "").unwrap();
    }
    root
}

#[test]
fn hides_matching_files_in_every_folder_and_folders_that_hold_nothing_else() {
    let root = agent_vault();
    assert_eq!(filtered(&root, AGENT_FILES, false), ["Project", "Home.md"]);
    let project = root.join("Project");
    assert_eq!(filtered(&project, AGENT_FILES, false), ["Plan.md"]);
    assert!(filtered(&project.join("Sub"), AGENT_FILES, false).is_empty());
}

#[test]
fn show_all_lists_the_hidden_files_and_their_folders() {
    let root = agent_vault();
    assert_eq!(
        filtered(&root, AGENT_FILES, true),
        ["Agents", "Project", "AGENTS.md", "CLAUDE.md", "Home.md"]
    );
    assert_eq!(
        filtered(&root.join("Project"), AGENT_FILES, true),
        ["Sub", "GEMINI.md", "Plan.md"]
    );
}

#[test]
fn matches_globs_against_the_file_name_and_skips_invalid_patterns() {
    let root = agent_vault();
    assert_eq!(
        filtered(&root.join("Project"), &["[", "P*.md"], false),
        ["Sub", "GEMINI.md"]
    );
    // The match is case-sensitive, and an empty list hides nothing.
    assert_eq!(filtered(&root, &["claude.md"], false).len(), 5);
    assert_eq!(filtered(&root, &[], false).len(), 5);
}

/// Agent scripts show in the Scripts view, not in the tree (ADR 0011 "Storage", #298).
#[test]
fn never_lists_the_agents_folder() {
    let root = TestDir::new("nixe-tree-agents-");
    fs::create_dir_all(root.join(".agents/scripts")).unwrap();
    fs::write(root.join(".agents/scripts/summarize.md"), "").unwrap();
    fs::write(root.join("Note.md"), "").unwrap();
    assert_eq!(filtered(&root, &[], false), ["Note.md"]);
    assert_eq!(filtered(&root, &[], true), ["Note.md"]);
}

#[test]
fn show_all_keeps_dot_files_hidden() {
    let root = TestDir::new("nixe-tree-dot-");
    fs::write(root.join(".secret.md"), "").unwrap();
    fs::write(root.join("Note.md"), "").unwrap();
    assert_eq!(filtered(&root, &[], true), ["Note.md"]);
}

fn inbox_names(root: &Path, dir: &Path, folder: &str, hidden: &[&str]) -> Vec<String> {
    let hidden: Vec<String> = hidden.iter().map(|p| p.to_string()).collect();
    let inbox = Inbox {
        root: root.to_path_buf(),
        folder: folder.to_string(),
    };
    list_dir(dir, &hidden, false, Some(&inbox))
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect()
}

#[test]
fn lists_an_inbox_that_holds_only_images_and_its_images() {
    let root = TestDir::new("nixe-tree-inbox-");
    fs::create_dir_all(root.join("Inbox")).unwrap();
    for file in ["a.JPG", "b.jpeg", "c.png", "d.gif", "e.webp", "f.heic"] {
        fs::write(root.join("Inbox").join(file), "").unwrap();
    }
    fs::write(root.join("Inbox/notes.txt"), "").unwrap();
    fs::write(root.join("Inbox/.hidden.png"), "").unwrap();
    assert_eq!(inbox_names(&root, &root, "Inbox", &[]), ["Inbox"]);
    assert_eq!(
        inbox_names(&root, &root.join("Inbox"), "Inbox", &[]),
        ["a.JPG", "b.jpeg", "c.png", "d.gif", "e.webp", "f.heic"]
    );
    // The user's patterns hide images of the inbox too.
    assert_eq!(
        inbox_names(&root, &root.join("Inbox"), "Inbox", &["*.[jgwhJ]*"]),
        ["c.png"]
    );
}

#[test]
fn lists_an_empty_inbox_and_nothing_when_it_is_missing() {
    let root = TestDir::new("nixe-tree-inbox-empty-");
    assert!(inbox_names(&root, &root, "Inbox", &[]).is_empty());
    fs::create_dir_all(root.join("Inbox")).unwrap();
    assert_eq!(inbox_names(&root, &root, "Inbox", &[]), ["Inbox"]);
}

#[test]
fn lists_the_configured_inbox_folder_and_the_folders_leading_to_it() {
    let root = TestDir::new("nixe-tree-inbox-role-");
    fs::create_dir_all(root.join("Notes/In")).unwrap();
    fs::create_dir_all(root.join("Inbox")).unwrap();
    fs::write(root.join("Notes/In/a.png"), "").unwrap();
    fs::write(root.join("Inbox/a.png"), "").unwrap();
    assert_eq!(inbox_names(&root, &root, "Notes/In", &[]), ["Notes"]);
    let notes = root.join("Notes");
    assert_eq!(inbox_names(&root, &notes, "Notes/In", &[]), ["In"]);
    assert_eq!(
        inbox_names(&root, &notes.join("In"), "Notes/In", &[]),
        ["a.png"]
    );
    assert!(inbox_names(&root, &root.join("Inbox"), "Notes/In", &[]).is_empty());
}

#[test]
fn keeps_images_outside_the_inbox_hidden() {
    let root = TestDir::new("nixe-tree-inbox-outside-");
    fs::create_dir_all(root.join("Inbox/Sub")).unwrap();
    fs::create_dir_all(root.join("Pictures")).unwrap();
    for file in ["a.png", "Pictures/a.png", "Inbox/Sub/a.png"] {
        fs::write(root.join(file), "").unwrap();
    }
    assert_eq!(inbox_names(&root, &root, "Inbox", &[]), ["Inbox"]);
    assert!(inbox_names(&root, &root.join("Pictures"), "Inbox", &[]).is_empty());
    assert!(inbox_names(&root, &root.join("Inbox"), "Inbox", &[]).is_empty());
}

#[test]
fn a_hidden_pattern_takes_the_inbox_out() {
    let root = TestDir::new("nixe-tree-inbox-hidden-");
    fs::create_dir_all(root.join("Inbox")).unwrap();
    fs::write(root.join("Inbox/a.png"), "").unwrap();
    assert!(inbox_names(&root, &root, "Inbox", &["Inbox"]).is_empty());
}
