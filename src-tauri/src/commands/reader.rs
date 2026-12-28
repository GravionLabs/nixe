//! Commands of the readers: images as data URIs, EPUB and PDF books, reading positions and highlights.

use crate::command_error::CommandError;
use crate::{epub, highlights, pdf, reading, AppState};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use super::files::vault_root_of;
use crate::access::Access;

/// The media type of an image or font by its extension.
pub(crate) fn media_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => return None,
    })
}

pub(crate) fn data_uri(path: &Path, bytes: &[u8]) -> Option<String> {
    use base64::Engine;
    let media = media_type(path)?;
    Some(format!(
        "data:{media};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// An image of a note as a `data:` URI, for the standalone HTML export. `None` for a file that
/// is missing or no image.
#[tauri::command]
pub(crate) fn read_data_uri(access: State<'_, Access>, path: String) -> Option<String> {
    image_data_uri(&access, Path::new(&path))
}

fn image_data_uri(access: &Access, path: &Path) -> Option<String> {
    let real = access.readable(path).ok()?;
    data_uri(&real, &std::fs::read(&real).ok()?)
}

/// A file of the frontend bundle (the KaTeX fonts) as a `data:` URI. `None` in a dev build,
/// which serves the files from the dev server.
#[tauri::command]
pub(crate) fn read_bundled_data_uri(app: AppHandle, path: String) -> Option<String> {
    let asset = app.asset_resolver().get(path.clone())?;
    data_uri(Path::new(&path), &asset.bytes)
}

/// The roots of `roots` the user chose: the webview names them, it does not widen them.
fn chosen_roots(access: &Access, roots: Vec<String>) -> Vec<PathBuf> {
    roots
        .into_iter()
        .map(PathBuf::from)
        .filter(|root| access.covers_folder(root))
        .collect()
}

/// The bytes of an `.epub` book for the reader (#486). Only a book in the vault or in one of the
/// `roots` of the open workspace is returned, up to `epub::MAX_BYTES`.
#[tauri::command]
pub(crate) fn read_epub(
    app: AppHandle,
    state: State<'_, AppState>,
    access: State<'_, Access>,
    path: String,
    roots: Vec<String>,
) -> Result<tauri::ipc::Response, CommandError> {
    let mut allowed = chosen_roots(&access, roots);
    allowed.extend(state.vault_root.lock().unwrap().clone());
    // The books that were downloaded (#491) live outside every vault.
    allowed.extend(books_dir(&app).ok());
    (epub::read_epub(&allowed, Path::new(&path)).map(tauri::ipc::Response::new))
        .map_err(CommandError::read)
}

/// The bytes of a `.pdf` document for the PDF tab (#831). Only a PDF in the vault or in one of
/// the `roots` of the open workspace is returned, up to `pdf::MAX_BYTES`. Read off the main
/// thread: a PDF can be large.
#[tauri::command]
pub(crate) async fn read_pdf(
    state: State<'_, AppState>,
    access: State<'_, Access>,
    path: String,
    roots: Vec<String>,
) -> Result<tauri::ipc::Response, CommandError> {
    let mut allowed = chosen_roots(&access, roots);
    allowed.extend(state.vault_root.lock().unwrap().clone());
    (tauri::async_runtime::spawn_blocking(move || pdf::read_pdf(&allowed, Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new))
    .map_err(CommandError::read)
}

/// `books/` of the app data directory: the downloaded EPUB books, never inside a vault (#491).
pub(crate) fn books_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("books"))
        .map_err(|e| e.to_string())
}

/// Downloads the EPUB book at an `https` URL into `books/` of the app data directory and returns
/// its path; a book downloaded before is reused (#491).
#[tauri::command]
pub(crate) async fn download_epub(app: AppHandle, url: String) -> Result<String, CommandError> {
    let dir = books_dir(&app)?;
    crate::command_error::blocking(move || {
        epub::download_epub(&dir, &url, epub::MAX_BYTES).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

/// The saved reading position (JSON text) of an EPUB book in the open vault (#489); `None` when
/// there is none, the file is damaged or no vault is open.
#[tauri::command]
pub(crate) fn read_epub_position(state: State<'_, AppState>, key: String) -> Option<String> {
    reading::read_position(&vault_root_of(&state).ok()?, reading::Kind::Epub, &key)
}

/// Saves the reading position of an EPUB book in `.nixe/epub/` of the open vault.
#[tauri::command]
pub(crate) fn write_epub_position(
    state: State<'_, AppState>,
    key: String,
    content: String,
) -> Result<(), CommandError> {
    (reading::write_position(&vault_root_of(&state)?, reading::Kind::Epub, &key, &content))
        .map_err(CommandError::from)
}

/// The saved reading position (JSON text) of a PDF in the open vault (#838); `None` when there is
/// none, the file is damaged or no vault is open.
#[tauri::command]
pub(crate) fn read_pdf_position(state: State<'_, AppState>, key: String) -> Option<String> {
    reading::read_position(&vault_root_of(&state).ok()?, reading::Kind::Pdf, &key)
}

/// Saves the reading position of a PDF in `.nixe/pdf/` of the open vault.
#[tauri::command]
pub(crate) fn write_pdf_position(
    state: State<'_, AppState>,
    key: String,
    content: String,
) -> Result<(), CommandError> {
    (reading::write_position(&vault_root_of(&state)?, reading::Kind::Pdf, &key, &content))
        .map_err(CommandError::from)
}

/// Adds a highlight of a book, a saved link or a PDF to `.nixe/highlights/` of the open vault (#822)
/// and returns it with its id.
#[tauri::command]
pub(crate) fn highlight_add(
    state: State<'_, AppState>,
    highlight: highlights::NewHighlight,
) -> Result<highlights::Highlight, CommandError> {
    (highlights::add(&vault_root_of(&state)?, highlight)).map_err(CommandError::from)
}

/// The highlights of the source `root`/`path`, oldest first; with `url` also the link highlights
/// stored under another path with that URL. Empty when no vault is open.
#[tauri::command]
pub(crate) fn highlight_list(
    state: State<'_, AppState>,
    root: String,
    path: String,
    url: Option<String>,
) -> Vec<highlights::Highlight> {
    vault_root_of(&state)
        .map(|v| highlights::list(&v, &root, &path, url.as_deref()))
        .unwrap_or_default()
}

/// The highlight `id`; `None` when there is none or its file is damaged.
#[tauri::command]
pub(crate) fn highlight_get(
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<highlights::Highlight>, CommandError> {
    (highlights::get(&vault_root_of(&state)?, &id)).map_err(CommandError::read)
}

/// Replaces the comment of the highlight `id` and returns the highlight.
#[tauri::command]
pub(crate) fn highlight_set_comment(
    state: State<'_, AppState>,
    id: String,
    comment: String,
) -> Result<highlights::Highlight, CommandError> {
    (highlights::set_comment(&vault_root_of(&state)?, &id, &comment)).map_err(CommandError::from)
}

/// Deletes the file of the highlight `id`.
#[tauri::command]
pub(crate) fn highlight_remove(state: State<'_, AppState>, id: String) -> Result<(), CommandError> {
    (highlights::remove(&vault_root_of(&state)?, &id)).map_err(CommandError::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path_to_string;

    #[test]
    fn images_become_data_uris_and_other_files_do_not() {
        assert_eq!(
            data_uri(Path::new("a/B.PNG"), b"hi").as_deref(),
            Some("data:image/png;base64,aGk=")
        );
        assert!(data_uri(Path::new("notes.md"), b"hi").is_none());
        assert!(image_data_uri(&Access::default(), Path::new("/definitely/missing.png")).is_none());
    }

    #[test]
    fn an_image_or_a_root_outside_the_chosen_folders_is_refused() {
        let dir = crate::test_dir::TestDir::new("nixe-reader-access-");
        std::fs::create_dir_all(dir.join("vault")).unwrap();
        std::fs::create_dir_all(dir.join("other")).unwrap();
        std::fs::write(dir.join("other/a.png"), "x").unwrap();
        let access = Access::default();
        access.grant(&dir.join("vault"));
        assert!(image_data_uri(&access, &dir.join("other/a.png")).is_none());
        let roots = vec![
            path_to_string(&dir.join("vault")),
            path_to_string(&dir.join("other")),
        ];
        assert_eq!(
            chosen_roots(&access, roots),
            [PathBuf::from(path_to_string(&dir.join("vault")))]
        );
    }
}
