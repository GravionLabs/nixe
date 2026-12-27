use super::*;

#[test]
fn the_title_of_a_file_comes_from_its_url() {
    assert_eq!(
        file_title("https://a.com/x/My%20Doc.v2.pdf#p").as_deref(),
        Some("My Doc.v2")
    );
    assert_eq!(
        file_title("https://a.com/x/readme").as_deref(),
        Some("readme")
    );
    assert_eq!(file_title("https://a.com/").as_deref(), None);
    assert_eq!(file_title("https://a.com").as_deref(), None);
}

fn known(pairs: &[(&str, &str)]) -> KnownUrls {
    let mut known = KnownUrls::default();
    for (url, path) in pairs {
        known.add(url, PathBuf::from(path));
    }
    known
}

#[test]
fn resolve_checks_the_url_and_finds_the_note_in_any_spelling() {
    let known = known(&[("https://example.com/a?utm_source=x", "/v/Links/A.md")]);
    let mut warnings = Vec::new();
    assert_eq!(
        resolve(" https://EXAMPLE.com/a/#top ", &known, &mut warnings),
        Ok(Resolved::Existing(PathBuf::from("/v/Links/A.md")))
    );
    assert_eq!(
        resolve(" https://example.com/b ", &known, &mut warnings),
        Ok(Resolved::New("https://example.com/b".into()))
    );
    assert!(matches!(
        resolve("ftp://example.com/a", &known, &mut warnings),
        Err(ClipError::Url(_))
    ));
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[test]
fn resolve_warns_once_when_the_index_is_not_readable() {
    let known = KnownUrls {
        unreadable: Some("locked".into()),
        ..KnownUrls::default()
    };
    let mut warnings = Vec::new();
    assert_eq!(
        resolve("https://example.com/a", &known, &mut warnings),
        Ok(Resolved::New("https://example.com/a".into()))
    );
    assert_eq!(
        warnings,
        ["https://example.com/a: index not readable (locked); not checked for a saved copy"]
    );
}

#[test]
fn known_urls_are_read_once_from_the_index_and_keep_the_first_note() {
    let root = tmp("known");
    std::fs::create_dir_all(root.join("Links")).unwrap();
    for name in ["B", "A"] {
        std::fs::write(
            root.join(format!("Links/{name}.md")),
            "---\ntype: link\nurl: https://X.test/p/?utm_medium=m\n---\n",
        )
        .unwrap();
    }
    std::fs::write(root.join("Plain.md"), "---\nurl: https://y.test/p\n---\n").unwrap();
    crate::index::OPENS.with(|n| n.set(0));
    let mut known = KnownUrls::load(&root, &data(&root));
    assert_eq!(crate::index::OPENS.with(|n| n.get()), 1);
    let root = dunce::canonicalize(&root).unwrap();
    assert_eq!(
        known.find("https://x.test/p"),
        Some(&*root.join("Links/A.md"))
    );
    assert_eq!(known.find("https://y.test/p"), None);
    known.add("https://y.test/p/", root.join("Links/Y.md"));
    assert_eq!(
        known.find("https://Y.test/p"),
        Some(&*root.join("Links/Y.md"))
    );
}

#[test]
fn source_fetches_only_for_fetch_and_a_failure_is_data() {
    let given = source(
        Source::Given("<p>x</p>".into()),
        "https://a.test/",
        &no_network,
    );
    assert_eq!(given.html.as_deref(), Some("<p>x</p>"));
    let export = Export {
        title: Some("Saved".into()),
        description: None,
    };
    let exported = source(
        Source::Export(export.clone()),
        "https://a.test/",
        &no_network,
    );
    assert_eq!(
        exported,
        Sourced {
            html: None,
            fetch_error: None,
            export: Some(export.clone()),
            ..Sourced::default()
        }
    );
    let fetched = source(
        Source::Fetch(None),
        "https://a.test/",
        &serve("latin1.html"),
    );
    assert!(fetched.html.unwrap().contains("Käse"));
    let down = |url: &str| Err(format!("{url}: 404"));
    assert_eq!(
        source(
            Source::Fetch(Some(export.clone())),
            "https://a.test/",
            &down
        ),
        Sourced {
            html: None,
            fetch_error: Some("https://a.test/: 404".into()),
            export: Some(export),
            ..Sourced::default()
        }
    );
}

#[test]
fn compose_takes_the_typed_description_else_the_page_else_the_export() {
    let page =
        Some("<head><title>Page</title><meta name=description content='Of the page'></head>");
    let export = Sourced {
        export: Some(Export {
            title: Some("Bookmark".into()),
            description: Some("Of the export".into()),
        }),
        ..Sourced::default()
    };
    let mut req = request("https://example.com/a");
    req.description = Some("Typed".into());
    assert_eq!(
        draft(&req, page, export.clone()).description.as_deref(),
        Some("Typed")
    );
    req.description = None;
    assert_eq!(
        draft(&req, page, export.clone()).description.as_deref(),
        Some("Of the page")
    );
    assert_eq!(
        draft(&req, Some("<title>Page</title>"), export.clone())
            .description
            .as_deref(),
        Some("Of the export")
    );
    assert_eq!(
        draft(&req, page, Sourced::default()).description.as_deref(),
        Some("Of the page")
    );
}

#[test]
fn compose_titles_a_note_without_a_page_after_the_export_or_the_url() {
    let req = request("https://www.example.com/a");
    let bookmark = Export {
        title: Some("Bookmark".into()),
        description: None,
    };
    // A page: its title, never the one of the export; without one the host.
    let with_page = Sourced {
        export: Some(bookmark.clone()),
        ..Sourced::default()
    };
    assert_eq!(
        draft(&req, Some("<title>Page</title>"), with_page.clone()).title,
        "Page"
    );
    assert_eq!(
        draft(&req, Some(""), with_page.clone()).title,
        "example.com"
    );
    // No page: the export, else the URL of a failed fetch, else the host.
    assert_eq!(draft(&req, None, with_page).title, "Bookmark");
    let failed = Sourced {
        fetch_error: Some("down".into()),
        ..Sourced::default()
    };
    assert_eq!(
        draft(&req, None, failed.clone()).title,
        "https://www.example.com/a"
    );
    let mut titled = request("https://www.example.com/a");
    titled.title = Some("Mine".into());
    assert_eq!(draft(&titled, None, failed).title, "Mine");
    let untitled = Sourced {
        export: Some(Export::default()),
        ..Sourced::default()
    };
    assert_eq!(draft(&req, None, untitled).title, "example.com");
}
