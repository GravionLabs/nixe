use super::*;

/// A stand-in for the network: the public rule refuses every server a test can start.
#[cfg(desktop)]
fn page(_: &str) -> Result<crate::links::fetch::Page, String> {
    Ok(crate::links::fetch::Page {
        bytes: b"<html><head><title>Zebrafinch notes</title></head><body><article><p>Quokka \
                 facts and some more readable words so that the reader keeps this text around.\
                 </p></article></body></html>"
            .to_vec(),
        content_type: Some("text/html; charset=utf-8".into()),
    })
}

#[cfg(desktop)]
#[test]
fn clip_link_creates_a_note_then_returns_it_and_search_sees_it() {
    let dir = crate::test_dir::TestDir::new("mcp-clip-new-");
    let vault = dir.join("vault");
    std::fs::create_dir(&vault).unwrap();
    let mut server = open(&vault, &dir.join("app-data")).unwrap();
    server.fetcher = page;
    let args = |title: Option<&str>| {
        Parameters(ClipArgs {
            url: "https://example.com/page".into(),
            title: title.map(str::to_string),
            tags: Some(vec!["bird".into()]),
            folder: None,
            vault: None,
        })
    };
    let made: serde_json::Value =
        serde_json::from_str(&server.clip_link(args(None)).unwrap()).unwrap();
    assert_eq!(made["created"], true);
    let path = made["path"].as_str().unwrap().to_string();
    assert!(
        path.starts_with("Links/") && !Path::new(&path).is_absolute(),
        "{path}"
    );
    let text = std::fs::read_to_string(vault.join(&path)).unwrap();
    assert!(text.contains("type: link"), "{text}");

    let hits = server
        .search(Parameters(SearchArgs {
            query: "Zebrafinch".into(),
            roots: None,
        }))
        .unwrap();
    assert!(hits.contains(&path), "{hits}");

    // The same URL again returns the note and changes nothing.
    let again: serde_json::Value =
        serde_json::from_str(&server.clip_link(args(Some("Other"))).unwrap()).unwrap();
    assert_eq!(again["created"], false);
    assert_eq!(again["path"], path.as_str());
    assert_eq!(std::fs::read_to_string(vault.join(&path)).unwrap(), text);
    assert_eq!(std::fs::read_dir(vault.join("Links")).unwrap().count(), 1);
}

#[cfg(desktop)]
#[test]
fn a_clip_folder_stays_in_the_links_folder() {
    assert_eq!(links_subfolder("Links", "Links").unwrap(), "Links");
    assert_eq!(links_subfolder("./Links/a/", "Links").unwrap(), "Links/a");
    assert_eq!(links_subfolder("Links\\a", "Links").unwrap(), "Links/a");
    for bad in [
        "Notes",
        "Links2",
        "Link",
        "",
        "Links/../Notes",
        "/Links",
        ".",
    ] {
        assert!(links_subfolder(bad, "Links").is_err(), "{bad}");
    }
}
