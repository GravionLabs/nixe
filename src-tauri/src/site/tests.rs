use super::*;

#[test]
fn a_base_block_is_a_placeholder_on_the_published_page() {
    let dir = crate::test_dir::TestDir::new("nixe-site-base-");
    let (vault, out) = (dir.join("vault"), dir.join("out"));
    fs::create_dir_all(&vault).unwrap();
    fs::write(
        vault.join("Index.md"),
        "```Base\nviews:\n  - type: table\n```\n\n```yaml\nkept: 1\n```\n\nafter\n",
    )
    .unwrap();
    export_site(&SiteOptions {
        root: vault.clone(),
        folder: vault,
        out: out.clone(),
        exclude: Vec::new(),
    })
    .unwrap();
    let page = fs::read_to_string(out.join("index.html")).unwrap();
    assert!(page.contains(BASE_PLACEHOLDER), "{page}");
    assert!(!page.contains("type: table"), "{page}");
    assert!(page.contains("kept: 1") && page.contains("after"), "{page}");
}

/// Writes `notes` into a vault, exports it whole and returns the output folder and the summary.
fn export_notes(dir: &crate::test_dir::TestDir, notes: &[(&str, &[u8])]) -> (PathBuf, SiteSummary) {
    let (vault, out) = (dir.join("vault"), dir.join("out"));
    for (path, bytes) in notes {
        let file = vault.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, bytes).unwrap();
    }
    let summary = export_site(&SiteOptions {
        root: vault.clone(),
        folder: vault,
        out: out.clone(),
        exclude: Vec::new(),
    })
    .unwrap();
    (out, summary)
}

#[test]
fn a_comment_on_its_own_lines_is_not_published() {
    let dir = crate::test_dir::TestDir::new("nixe-site-comment-lines-");
    let (out, _) = export_notes(&dir, &[("Note.md", b"before\n\n%%\nsecret\n%%\n\nafter\n")]);
    let page = fs::read_to_string(out.join("Note.html")).unwrap();
    let index = fs::read_to_string(out.join("_nixe/search-index.js")).unwrap();
    assert!(!page.contains("secret"), "{page}");
    assert!(!index.contains("secret"), "{index}");
    assert!(page.contains("before") && page.contains("after"), "{page}");
}

#[test]
fn a_comment_with_markup_or_across_a_paragraph_is_not_published() {
    let dir = crate::test_dir::TestDir::new("nixe-site-comment-markup-");
    let (out, _) = export_notes(
        &dir,
        &[(
            "Note.md",
            b"one %% see *veiled* [[Other]] %% two\n\nthree %% spans\nlines %% four\n",
        )],
    );
    let page = fs::read_to_string(out.join("Note.html")).unwrap();
    let index = fs::read_to_string(out.join("_nixe/search-index.js")).unwrap();
    for gone in ["veiled", "Other", "spans", "lines", "%%"] {
        assert!(!page.contains(gone), "{gone}: {page}");
        assert!(!index.contains(gone), "{gone}: {index}");
    }
    for kept in ["one", "two", "three", "four"] {
        assert!(page.contains(kept), "{kept}: {page}");
    }
}

#[test]
fn percent_signs_in_code_stay() {
    let dir = crate::test_dir::TestDir::new("nixe-site-comment-code-");
    let (out, _) = export_notes(
        &dir,
        &[(
            "Note.md",
            b"```mermaid\n%% a mermaid comment\ngraph TD\n```\n\nspan `%% x %%` end\n",
        )],
    );
    let page = fs::read_to_string(out.join("Note.html")).unwrap();
    assert!(page.contains("%% a mermaid comment"), "{page}");
    assert!(page.contains("<code>%% x %%</code> end"), "{page}");
}

#[test]
fn a_note_that_is_not_utf8_is_left_out_with_a_warning() {
    let dir = crate::test_dir::TestDir::new("nixe-site-latin1-");
    let (out, summary) = export_notes(&dir, &[("Bad.md", b"caf\xe9\n"), ("Good.md", b"fine\n")]);
    assert!(out.join("Good.html").is_file());
    assert!(!out.join("Bad.html").exists());
    assert_eq!(summary.warnings, ["Bad.md: not UTF-8, left out"]);
    assert_eq!((summary.pages, summary.excluded), (2, 1));
}

#[test]
fn notes_with_one_page_path_are_reported() {
    let dir = crate::test_dir::TestDir::new("nixe-site-collision-");
    let (out, summary) = export_notes(
        &dir,
        &[
            ("Note.markdown", b"from markdown\n"),
            ("Note.md", b"from md\n"),
        ],
    );
    let page = fs::read_to_string(out.join("Note.html")).unwrap();
    assert!(page.contains("from markdown"), "{page}");
    assert!(!page.contains("from md"), "{page}");
    assert_eq!(
        summary.warnings,
        ["Note.md: its page Note.html belongs to Note.markdown, left out"]
    );
    assert_eq!(summary.excluded, 1);
}

#[test]
fn an_export_without_problems_has_no_warnings() {
    let dir = crate::test_dir::TestDir::new("nixe-site-clean-");
    let (_, summary) = export_notes(&dir, &[("a/Note.md", b"x\n"), ("Note.md", b"y\n")]);
    assert!(summary.warnings.is_empty(), "{:?}", summary.warnings);
}

#[test]
fn paths_are_encoded_and_decoded() {
    assert_eq!(encode_path("a b/Ü.html"), "a%20b/%C3%9C.html");
    assert_eq!(decode("a%20b/%C3%9C%"), "a b/Ü%");
    assert_eq!(decode("%zz%4"), "%zz%4");
}

#[test]
fn pages_are_relative_to_the_output() {
    assert_eq!(page_path("a/B.md"), "a/B.html");
    assert_eq!(page_path("Index.md"), "index.html");
    assert_eq!(relative("a/b/C.html", "D.html"), "../../D.html");
    assert_eq!(relative("C.html", "a b/D.html"), "a%20b/D.html");
}

#[test]
fn links_are_joined_inside_the_vault() {
    assert_eq!(join_vault("a/B.md", "../C.md").as_deref(), Some("C.md"));
    assert_eq!(join_vault("a/B.md", "/x/C.md").as_deref(), Some("x/C.md"));
    assert_eq!(join_vault("a/B.md", "../../C.md"), None);
}

#[test]
fn headings_get_anchors() {
    assert_eq!(slug("Second heading!"), "second-heading");
    assert_eq!(slug("  A_b -- c "), "a-b-c");
}

#[test]
fn publish_false_is_recognised() {
    assert!(is_false(&Value::Bool(false)));
    assert!(is_false(&Value::String("No".into())));
    assert!(!is_false(&Value::Bool(true)));
}
