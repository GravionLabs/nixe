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
fn a_percent_line_in_code_of_a_quote_or_a_list_opens_no_comment() {
    for (_, note) in crate::vault::meta::cases::notes() {
        assert_eq!(super::comments::strip_comments(&note), note);
    }
}

#[test]
fn a_comment_in_a_quote_or_a_list_is_left_out() {
    let got = super::comments::strip_comments(crate::vault::meta::cases::COMMENTED);
    assert!(!got.contains("secret") && !got.contains("%%"), "{got}");
    assert!(got.contains("shown") && got.ends_with("end\n"), "{got}");
}

#[test]
fn the_page_holds_the_text_below_a_callout_with_a_mermaid_comment() {
    let dir = crate::test_dir::TestDir::new("site-callout-mermaid");
    let note = b"> [!note]\n> ```mermaid\n> %% a mermaid comment\n> graph TD\n> ```\n\nbelow\n";
    let (out, _) = export_notes(&dir, &[("Note.md", note)]);
    let page = std::fs::read_to_string(out.join("Note.html")).unwrap();
    assert!(page.contains("<p>below</p>"), "{page}");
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

/// Exports the vault of `dir` whole again (after `export_notes`).
fn export_again(dir: &crate::test_dir::TestDir) -> SiteSummary {
    let vault = dir.join("vault");
    export_site(&SiteOptions {
        root: vault.clone(),
        folder: vault,
        out: dir.join("out"),
        exclude: Vec::new(),
    })
    .unwrap()
}

#[test]
fn an_unpublished_note_disappears_on_the_next_export_and_a_foreign_file_stays() {
    let dir = crate::test_dir::TestDir::new("nixe-site-stale-unpublish-");
    let (out, first) = export_notes(
        &dir,
        &[("Keep.md", b"keep\n"), ("Secret.md", b"the hidden word\n")],
    );
    assert_eq!(first.removed, 0);
    assert!(out.join("Secret.html").is_file());
    fs::write(out.join("CNAME"), "notes.example.org").unwrap();
    fs::create_dir_all(out.join("extra")).unwrap();
    fs::write(out.join("extra/own.html"), "mine").unwrap();
    fs::write(
        dir.join("vault/Secret.md"),
        "---\npublish: false\n---\nthe hidden word\n",
    )
    .unwrap();

    let second = export_again(&dir);

    assert!(!out.join("Secret.html").exists());
    assert!(out.join("Keep.html").is_file());
    assert_eq!(
        fs::read_to_string(out.join("CNAME")).unwrap(),
        "notes.example.org"
    );
    assert_eq!(
        fs::read_to_string(out.join("extra/own.html")).unwrap(),
        "mine"
    );
    let index = fs::read_to_string(out.join("_nixe/search-index.js")).unwrap();
    assert!(!index.contains("hidden word"), "{index}");
    assert_eq!(second.removed, 1);
}

#[test]
fn a_renamed_note_leaves_no_old_page_or_empty_folder() {
    let dir = crate::test_dir::TestDir::new("nixe-site-stale-rename-");
    let (out, _) = export_notes(
        &dir,
        &[("old/Note.md", b"![[pic.png]]\n"), ("old/pic.png", b"png")],
    );
    assert!(out.join("old/Note.html").is_file() && out.join("old/pic.png").is_file());
    fs::create_dir_all(dir.join("vault/new")).unwrap();
    fs::rename(dir.join("vault/old/Note.md"), dir.join("vault/new/Note.md")).unwrap();
    fs::remove_file(dir.join("vault/old/pic.png")).unwrap();
    fs::remove_dir(dir.join("vault/old")).unwrap();

    let summary = export_again(&dir);

    assert!(out.join("new/Note.html").is_file());
    assert!(!out.join("old").exists());
    assert_eq!(summary.removed, 2);
}

#[test]
fn a_folder_with_a_foreign_file_stays_when_its_pages_go() {
    let dir = crate::test_dir::TestDir::new("nixe-site-stale-folder-");
    let (out, _) = export_notes(&dir, &[("a/Note.md", b"x\n"), ("Top.md", b"y\n")]);
    fs::write(out.join("a/notes.txt"), "mine").unwrap();
    fs::remove_file(dir.join("vault/a/Note.md")).unwrap();

    export_again(&dir);

    assert!(!out.join("a/Note.html").exists());
    assert!(out.join("a/notes.txt").is_file());
}

#[test]
fn a_first_export_without_a_manifest_removes_nothing() {
    let dir = crate::test_dir::TestDir::new("nixe-site-stale-first-");
    let out = dir.join("out");
    fs::create_dir_all(&out).unwrap();
    fs::write(out.join("Old.html"), "from somewhere else").unwrap();

    let (_, summary) = export_notes(&dir, &[("Note.md", b"x\n")]);

    assert!(out.join("Old.html").is_file());
    assert_eq!(summary.removed, 0);
}

#[test]
fn a_broken_manifest_removes_nothing_and_warns() {
    let dir = crate::test_dir::TestDir::new("nixe-site-stale-broken-");
    let (out, _) = export_notes(&dir, &[("Gone.md", b"x\n"), ("Keep.md", b"y\n")]);
    fs::write(out.join("_nixe/manifest.json"), "{ cut off").unwrap();
    fs::remove_file(dir.join("vault/Gone.md")).unwrap();

    let summary = export_again(&dir);

    assert!(out.join("Gone.html").is_file());
    assert_eq!(summary.removed, 0);
    assert_eq!(
        summary.warnings,
        ["_nixe/manifest.json: not a manifest of this version, nothing removed"]
    );
}

#[test]
fn the_manifest_lists_every_file_the_export_wrote() {
    let dir = crate::test_dir::TestDir::new("nixe-site-manifest-list-");
    let (out, _) = export_notes(
        &dir,
        &[("a/Note.md", b"![[pic.png]]\n"), ("a/pic.png", b"png")],
    );
    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(out.join("_nixe/manifest.json")).unwrap())
            .unwrap();
    let listed: Vec<&str> = manifest["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f.as_str().unwrap())
        .collect();
    assert_eq!(manifest["version"], 1);
    assert_eq!(
        listed,
        [
            ".nojekyll",
            "_nixe/search-index.js",
            "_nixe/search.js",
            "_nixe/site.css",
            "a/Note.html",
            "a/pic.png",
            "index.html",
        ]
    );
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
