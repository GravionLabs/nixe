//! The command of the New Link dialog: saves a link note and hands its copies of `links.archive`
//! over to the archive queue (`links::queue`).

use crate::command_error::CommandError;
use tauri::AppHandle;

/// What the New Link dialog asks for; a blank description leaves the one of the page.
fn link_request(
    url: String,
    tags: Vec<String>,
    folder: Option<String>,
    description: Option<String>,
) -> super::ClipRequest {
    super::ClipRequest {
        url: url.trim().to_string(),
        tags,
        folder,
        description: description
            .map(|d| d.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|d| !d.is_empty()),
        ..super::ClipRequest::default()
    }
}

/// Saves the page of `url` as a link note (the New Link dialog) like `nixe clip` and returns as
/// soon as the note is written; the copies of `links.archive` are made by the queue of the app
/// (`links::queue`). A URL that is saved already gives that note (`created: false`); a page that
/// cannot be fetched is saved with the URL (`fetchError`).
#[tauri::command]
pub async fn clip_link(
    app: AppHandle,
    root: String,
    url: String,
    tags: Vec<String>,
    folder: Option<String>,
    description: Option<String>,
) -> Result<super::LinkSaved, CommandError> {
    use tauri::Manager;
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    app.state::<crate::access::Access>()
        .folder(std::path::Path::new(&root))?;
    crate::command_error::blocking(move || {
        let (mut saved, deferred) = super::save_link(
            std::path::Path::new(&root),
            &data_dir,
            link_request(url, tags, folder, description),
            &chrono::Local::now().fixed_offset(),
            &super::fetch::fetch,
        )
        .map_err(|e| e.to_string())?;
        super::queue::hand_over(&app, &mut saved, deferred);
        Ok(saved)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::fetch::Page;
    use crate::links::{ClipError, ClipRequest, LinkSaved};
    use crate::test_dir::TestDir;

    fn page(_: &str) -> Result<Page, String> {
        Ok(Page {
            bytes: br#"<html><head><title>Page title</title><meta name="description" content="Of the page"></head><body><p>Hello there, this is a page with some text.</p></body></html>"#.to_vec(),
            content_type: Some("text/html".into()),
        })
    }

    fn down(_: &str) -> Result<Page, String> {
        Err("network unreachable".into())
    }

    fn save(
        root: &std::path::Path,
        request: ClipRequest,
        fetcher: crate::links::fetch::Fetcher,
    ) -> Result<LinkSaved, ClipError> {
        let now = chrono::DateTime::parse_from_rfc3339("2026-11-29T09:30:00+01:00").unwrap();
        let data = root.with_extension("data");
        crate::links::save_link(root, &data, request, &now, fetcher).map(|(saved, _)| saved)
    }

    #[test]
    fn the_dialog_saves_into_the_collection_with_its_tags_and_description() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let request = link_request(
            " https://example.com/a ".into(),
            vec!["#reading".into()],
            Some("Links/Recipes".into()),
            Some("My own\nwords".into()),
        );
        let saved = save(&root, request.clone(), &page).unwrap();
        assert!(saved.created);
        assert_eq!(saved.fetch_error, None);
        assert!(saved.path.ends_with("/Links/Recipes/Page title.md"));
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("https://example.com/a"), "{text}");
        assert!(text.contains("reading"), "{text}");
        assert!(text.contains("My own words"), "{text}");
        assert!(!text.contains("Of the page"), "{text}");
        assert!(text.contains("## Archive"), "{text}");

        let again = save(&root, request, &page).unwrap();
        assert!(!again.created);
        assert_eq!(again.path, saved.path);
    }

    #[test]
    fn a_blank_description_keeps_the_one_of_the_page() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let url = "https://example.com/b".to_string();
        let request = link_request(url, Vec::new(), None, Some("  ".into()));
        let saved = save(&root, request, &page).unwrap();
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("Of the page"), "{text}");
    }

    #[test]
    fn without_network_the_note_holds_the_url_and_no_reader_text() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        let config = r#"{"links":{"archive":["html"]}}"#;
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
        let url = "https://example.com/c".to_string();
        let request = link_request(url, vec!["later".into()], None, None);
        let saved = save(&root, request, &down).unwrap();
        assert!(saved.created);
        assert_eq!(saved.fetch_error.as_deref(), Some("network unreachable"));
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("https://example.com/c"), "{text}");
        assert!(text.contains("later"), "{text}");
        assert!(!text.contains("## Archive"), "{text}");
        assert!(!root.join("Links/.archive").exists());
    }

    #[test]
    fn an_invalid_url_is_an_error_and_writes_nothing() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let url = "file:///etc/passwd".to_string();
        let request = link_request(url, Vec::new(), None, None);
        let error = save(&root, request, &page).unwrap_err();
        assert!(matches!(error, ClipError::Url(_)));
        assert!(!root.join("Links").exists());
    }
}
