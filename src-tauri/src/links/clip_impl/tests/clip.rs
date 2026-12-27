use super::*;

#[test]
fn clips_an_article() {
    let root = tmp("article");
    let mut req = request("https://example.com/articles/vault-first?utm=1");
    req.tags = vec![
        "#reading".into(),
        "reading".into(),
        " ".into(),
        "web".into(),
    ];
    let r = clip_now(&root, req, &at(), &serve("article.html")).unwrap();
    assert!(r.created);
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.path, root.join("Links/Keeping notes as plain files.md"));
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.starts_with(
            "---\ntype: link\nurl: https://example.com/articles/vault-first\n\
     title: Keeping notes as plain files\ntags:\n  - reading\n  - web\n\
     saved: 2026-11-20T09:30:00+01:00\nstatus: unread\n\
     description: A short article about keeping notes as plain files & folders.\n\
     image: https://example.com/images/vault-first.png\nsite: Example Site\n---\n\n\
     > A short article about keeping notes as plain files & folders.\n\n## Notes\n\n## Archive\n\n"
        ),
        "{text}"
    );
    assert!(text.contains("Plain files outlive every application."));
    assert!(text.contains("[backup story](https://example.com/backup)"));
    assert!(!text.contains("Copyright Example Site"));
    // The note is a valid link note for the rest of the app.
    let (fm, _) = text[4..].split_once("\n---\n").unwrap();
    let yaml: serde_yaml_ng::Value = serde_yaml_ng::from_str(fm).unwrap();
    assert_eq!(yaml["type"], "link");
}

#[test]
fn the_favicon_is_stored_as_an_absolute_web_address() {
    let root = tmp("favicon");
    let favicon = |url: &str, head: &str| {
        let mut req = request(url);
        req.source = Source::Given(format!("<head><title>T</title>{head}</head>"));
        let r = clip_now(&root, req, &at(), &no_network).unwrap();
        std::fs::read_to_string(&r.path)
            .unwrap()
            .lines()
            .find_map(|l| l.strip_prefix("favicon: ").map(str::to_string))
    };
    assert_eq!(
        favicon(
            "https://example.com/blog/",
            "<link rel=icon href='icon.png'>"
        )
        .as_deref(),
        Some("https://example.com/blog/icon.png")
    );
    assert_eq!(
        favicon(
            "https://example.com/b",
            "<link rel=icon href='//cdn.example.com/i.ico'>"
        )
        .as_deref(),
        Some("https://cdn.example.com/i.ico")
    );
    // Nothing declared, or no web address: the key is left out.
    assert_eq!(favicon("https://example.com/c", ""), None);
    assert_eq!(
        favicon(
            "https://example.com/d",
            "<link rel=icon href='data:image/png;base64,AA=='>"
        ),
        None
    );
}

#[test]
fn given_html_skips_the_fetch_and_the_title_wins() {
    let root = tmp("given");
    let mut req = request("https://example.com/a");
    req.source = Source::Given(String::from_utf8(fixture("article.html")).unwrap());
    req.title = Some("My title".into());
    req.folder = Some("Links/Reading".into());
    let r = clip_now(&root, req, &at(), &no_network).unwrap();
    assert_eq!(r.path, root.join("Links/Reading/My title.md"));
    assert!(std::fs::read_to_string(&r.path)
        .unwrap()
        .contains("title: My title\n"));
}

#[test]
fn a_page_without_an_article_is_saved_with_a_warning() {
    let root = tmp("none");
    let r = clip_now(
        &root,
        request("https://example.net/app"),
        &at(),
        &serve("no-article.html"),
    )
    .unwrap();
    assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
    assert!(r.warnings[0].contains("Archive"));
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(!text.contains("## Archive"));
    assert!(text.contains("title: Dashboard\n"));
    assert!(text.contains("> Only a meta description here.\n"));
    assert!(text.contains("site: example.net\n"));
}

#[test]
fn a_page_in_latin1_is_decoded() {
    let root = tmp("latin1");
    let r = clip_now(
        &root,
        request("https://example.de/"),
        &at(),
        &serve("latin1.html"),
    )
    .unwrap();
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert_eq!(r.path.file_name().unwrap(), "Café über alles.md");
    assert!(text.contains("description: Größe und Fläche\n"), "{text}");
    assert!(text.contains("Der Käse ist für die Größe der Fläche wichtig"));
}

#[test]
fn a_page_without_a_title_is_named_after_its_host() {
    let root = tmp("notitle");
    let url = "https://www.example.org:8080/x";
    let r = clip_now(&root, request(url), &at(), &serve("no-title.html")).unwrap();
    assert_eq!(r.path, root.join("Links/example.org.md"));
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(text.contains("title: example.org\n"));
    assert!(text.contains("url: https://www.example.org:8080/x\n"));
    // Another page of the same name does not replace the note.
    let again = clip_now(
        &root,
        request("https://www.example.org:8080/y"),
        &at(),
        &serve("no-title.html"),
    )
    .unwrap();
    assert_eq!(again.path, root.join("Links/example.org 2.md"));
    assert!(r.path.exists());
}

#[test]
fn the_same_url_opens_the_existing_note() {
    let root = tmp("twice");
    let first = clip_now(
        &root,
        request("https://Example.com/articles/vault-first?utm_source=a#top"),
        &at(),
        &serve("article.html"),
    )
    .unwrap();
    assert!(first.created);
    let text = std::fs::read_to_string(&first.path).unwrap();
    assert!(
        text.contains("url: https://example.com/articles/vault-first\n"),
        "{text}"
    );
    // Another spelling of the address: no fetch, no second note.
    let again = clip_now(
        &root,
        request("https://example.com/articles/vault-first/?fbclid=x"),
        &at(),
        &no_network,
    )
    .unwrap();
    assert!(!again.created);
    assert_eq!(again.path, first.path);
    assert_eq!(std::fs::read_dir(root.join("Links")).unwrap().count(), 1);
    // Another page is a new note.
    let other = clip_now(
        &root,
        request("https://example.com/articles/other"),
        &at(),
        &serve("no-title.html"),
    )
    .unwrap();
    assert!(other.created);
    assert_ne!(other.path, first.path);
}

#[test]
fn the_canonical_address_of_the_page_is_looked_up_too() {
    let root = tmp("canonical");
    let first = clip_now(
        &root,
        request("https://example.com/articles/vault-first"),
        &at(),
        &serve("article.html"),
    )
    .unwrap();
    let again = clip_now(
        &root,
        request("https://example.com/share/123"),
        &at(),
        &serve("article.html"),
    )
    .unwrap();
    assert!(!again.created);
    assert_eq!(again.path, first.path);
}

#[test]
fn an_old_note_with_an_unnormalized_url_and_a_non_link_note_with_the_url() {
    let root = tmp("old");
    std::fs::create_dir_all(root.join("Links")).unwrap();
    std::fs::write(
        root.join("Links/Old.md"),
        "---\ntype: link\nurl: https://X.test/p/?utm_medium=m\n---\n",
    )
    .unwrap();
    std::fs::write(root.join("Plain.md"), "---\nurl: https://y.test/p\n---\n").unwrap();
    let old = clip_now(&root, request("https://x.test/p"), &at(), &no_network).unwrap();
    assert!(!old.created);
    assert_eq!(old.path, root.join("Links/Old.md"));
    let mut req = request("https://y.test/p");
    req.source = Source::Given("<title>Y</title>".into());
    assert!(clip_now(&root, req, &at(), &no_network).unwrap().created);
}

fn clip_with_config(name: &str, config: Option<&str>) -> (TestDir, ClipResult) {
    let root = tmp(name);
    if let Some(config) = config {
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
    }
    let mut req = request("https://example.com/a");
    req.source = Source::Given("<title>T</title>".into());
    let r = clip_now(&root, req, &at(), &no_network).unwrap();
    (root, r)
}

#[test]
fn the_role_links_sets_the_folder_of_new_link_notes() {
    let (root, r) = clip_with_config("role-set", Some(r#"{"folders":{"links":"Web/Saved"}}"#));
    assert_eq!(r.path, root.join("Web/Saved/T.md"));
    assert!(!root.join("Links").exists());
}

#[test]
fn without_the_role_links_the_folder_is_links() {
    for (name, config) in [
        ("role-none", None),
        ("role-other", Some(r#"{"folders":{"inbox":"In"}}"#)),
    ] {
        let (root, r) = clip_with_config(name, config);
        assert_eq!(r.path, root.join("Links/T.md"), "{name}");
    }
}

#[test]
fn a_role_outside_the_vault_is_ignored_and_the_folder_is_links() {
    for (i, role) in ["../out", "/abs/../..", "C:/x", "a/../../b"]
        .iter()
        .enumerate()
    {
        let config = format!(r#"{{"folders":{{"links":"{role}"}}}}"#);
        let (root, r) = clip_with_config(&format!("role-out{i}"), Some(&config));
        assert_eq!(r.path, root.join("Links/T.md"), "{role}");
    }
}

#[test]
fn the_given_folder_wins_over_the_role_links() {
    let root = tmp("role-wins");
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(
        root.join(".nixe/config.json"),
        r#"{"folders":{"links":"Web"}}"#,
    )
    .unwrap();
    let mut req = request("https://example.com/a");
    req.source = Source::Given("<title>T</title>".into());
    req.folder = Some("Mine".into());
    let r = clip_now(&root, req, &at(), &no_network).unwrap();
    assert_eq!(r.path, root.join("Mine/T.md"));
}

#[test]
fn a_page_that_cannot_be_fetched_gives_a_note_titled_with_the_url_in_one_call() {
    let root = tmp("unfetched");
    std::fs::create_dir_all(root.join(".nixe")).unwrap();
    std::fs::write(
        root.join(".nixe/config.json"),
        r#"{"links":{"archive":["html"]}}"#,
    )
    .unwrap();
    let calls = std::cell::Cell::new(0);
    let down = |url: &str| {
        calls.set(calls.get() + 1);
        Err(format!("{url}: connection refused"))
    };
    let mut req = request(" https://example.com/gone ");
    req.tags = vec!["later".into()];
    let r = clip_now(&root, req, &at(), &down).unwrap();
    assert_eq!(calls.get(), 1);
    assert!(r.created);
    assert_eq!(
        r.fetch_error.as_deref(),
        Some("https://example.com/gone: connection refused")
    );
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.path, root.join("Links/https---example.com-gone.md"));
    let text = std::fs::read_to_string(&r.path).unwrap();
    assert!(
        text.starts_with(
            "---\ntype: link\nurl: https://example.com/gone\n\
             title: https://example.com/gone\ntags:\n  - later\n"
        ),
        "{text}"
    );
    assert!(!text.contains("## Archive"), "{text}");
    assert!(!text.contains("archive:"), "{text}");
    assert!(!root.join("Links/.archive").exists());
}

#[test]
fn refuses_bad_urls_folders_and_failed_fetches() {
    let root = tmp("refuse");
    for url in ["ftp://x.test/", "example.com", "https://a b"] {
        assert!(matches!(
            clip_now(&root, request(url), &at(), &no_network),
            Err(ClipError::Url(_))
        ));
    }
    let mut req = request("https://x.test/");
    req.source = Source::Given("<title>T</title>".into());
    for folder in ["../out", "/abs", "C:/x", "a/../../b"] {
        req.folder = Some(folder.into());
        assert!(
            matches!(
                clip_now(&root, req.clone(), &at(), &no_network),
                Err(ClipError::Write(_))
            ),
            "{folder}"
        );
    }
    let fail = |_: &str| Err("boom".into());
    // `nixe clip`, the MCP tool and the browser host refuse a page they cannot fetch.
    assert_eq!(
        clip(&root, &data(&root), request("https://x.test/"), &fail),
        Err("boom".into())
    );
    assert!(!root.join("Links").exists());
}
