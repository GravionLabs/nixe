//! Attachments of the editor (#81): pasted images and dropped files are copied into the attachment
//! folder of `.nixe/config.json` (`attachments.folder`, else the role `attachments`) or `.obsidian/app.json` (`attachmentFolderPath`), all confined to the vault root.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::fileops::{canonical_root, confined_or_root};
use crate::photo;
use crate::vault::config::{self, Config};

/// `attachmentFolderPath` of `.obsidian/app.json`, with forward slashes.
fn obsidian_setting(root: &Path) -> Option<String> {
    let text = fs::read_to_string(root.join(".obsidian").join("app.json")).ok()?;
    let json = serde_json::from_str::<serde_json::Value>(&text).ok()?;
    let value = json.get("attachmentFolderPath")?.as_str()?;
    Some(value.replace('\\', "/"))
}

/// The attachment folder with its source: `attachments.folder` or the role `attachments` of
/// `.nixe/config.json`, else `attachmentFolderPath` of `.obsidian/app.json` as written there.
pub fn attachment_setting(root: &Path) -> Option<(String, &'static str)> {
    if let Some(folder) = Config::load(root).attachment_folder() {
        return Some((folder, config::SOURCE));
    }
    let value = obsidian_setting(root)?.trim().to_string();
    (!value.is_empty()).then_some((value, ".obsidian/app.json"))
}

/// The vault-relative folder (forward slashes, empty for the vault root) that holds the attachments
/// of a note in `note_dir` (vault-relative, empty for the root).
///
/// The setting is `/` or missing for the vault root, `./` for the folder of the note, `./sub` for a
/// subfolder of it, and any other value for a fixed folder.
pub fn attachment_folder(root: &Path, note_dir: &str) -> String {
    let setting = Config::load(root)
        .attachment_folder()
        .or_else(|| obsidian_setting(root))
        .unwrap_or_default();
    let relative = setting == "." || setting.starts_with("./");
    let tail = setting.trim_start_matches('.').trim_matches('/');
    let tail = if relative {
        tail
    } else {
        setting.trim_matches('/')
    };
    if !relative {
        return tail.to_string();
    }
    match (note_dir.trim_matches('/'), tail) {
        ("", t) => t.to_string(),
        (n, "") => n.to_string(),
        (n, t) => format!("{n}/{t}"),
    }
}

/// `name` when `taken(name)` is false, else `stem 1.ext`, `stem 2.ext`, …
pub fn unique_name(name: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(name) {
        return name.to_string();
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    };
    (1..)
        .map(|n| format!("{stem} {n}{ext}"))
        .find(|candidate| !taken(candidate))
        .expect("an unbounded range")
}

/// The last segment of `name`, refusing empty names and `.` / `..`.
fn file_name(name: &str) -> Result<String, String> {
    let last = name.replace('\\', "/");
    let last = last.rsplit('/').next().unwrap_or("").trim();
    if last.is_empty() || last == "." || last == ".." {
        return Err(format!("not a file name: {name}"));
    }
    Ok(last.to_string())
}

fn relative_to(root: &Path, path: &Path) -> Result<String, String> {
    path.strip_prefix(canonical_root(root)?)
        .map_err(|_| format!("outside the vault: {}", path.display()))
        .map(|p| p.to_string_lossy().replace('\\', "/"))
}

/// The vault-relative `folder` (empty for the root) as a path inside the vault, created when missing.
fn vault_folder(root: &Path, folder: &str) -> Result<PathBuf, String> {
    let canon_root = canonical_root(root)?;
    let dir = if folder.is_empty() {
        canon_root.clone()
    } else {
        let wanted = canon_root.join(folder);
        let dir = confined_or_root(root, &wanted)?;
        fs::create_dir_all(&dir).map_err(|e| format!("{folder}: {e}"))?;
        dunce::canonicalize(&dir).map_err(|e| format!("{folder}: {e}"))?
    };
    if !dir.starts_with(&canon_root) {
        return Err(format!("outside the vault: {folder}"));
    }
    Ok(dir)
}

/// The folder for the attachments of `note`, created when missing.
fn target_folder(root: &Path, note: &Path) -> Result<PathBuf, String> {
    let note_parent = note
        .parent()
        .ok_or_else(|| format!("outside the vault: {}", note.display()))?;
    let note_dir = relative_to(root, &confined_or_root(root, note_parent)?)?;
    vault_folder(root, &attachment_folder(root, &note_dir))
}

/// What a write into the attachment folder gave: the vault-relative paths of the new files, in
/// order (one, or one per page of a converted scan), and why a conversion failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Attached {
    pub paths: Vec<String>,
    /// The conversion failed and the original was written as it is (#949).
    pub warning: Option<String>,
}

impl Attached {
    fn one(path: String) -> Self {
        Attached {
            paths: vec![path],
            warning: None,
        }
    }
}

/// What a [`Converter`] made of a file written into the inbox.
#[derive(Debug, PartialEq, Eq)]
pub enum Conversion {
    /// Small enough, a PDF with a text layer or no photo: the file is written as it is.
    Unchanged,
    /// The files written instead of the original: name and bytes.
    Files(Vec<(String, Vec<u8>)>),
}

/// Shrinks a photo or a scan on its way into the inbox (#949); the real one is [`InboxConverter`].
pub trait Converter {
    fn convert(
        &self,
        name: &str,
        bytes: &[u8],
        language: Option<&str>,
    ) -> Result<Conversion, String>;
}

/// The conversion of the core (#947, #948): a JPEG or PNG photo, a HEIC photo (no decoder on the
/// desktop, so an error) and a scanned PDF. Any other file is left as it is.
pub struct InboxConverter;

fn stem_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i > 0 => &name[..i],
        _ => name,
    }
}

impl Converter for InboxConverter {
    fn convert(
        &self,
        name: &str,
        bytes: &[u8],
        language: Option<&str>,
    ) -> Result<Conversion, String> {
        let stem = stem_of(name);
        let pdf = bytes.starts_with(b"%PDF-") || name.to_lowercase().ends_with(".pdf");
        if pdf {
            return match photo::convert_scanned_pdf(bytes, stem, language) {
                Ok(photo::ScanConverted::Unchanged) => Ok(Conversion::Unchanged),
                Ok(photo::ScanConverted::Pages(pages)) => Ok(Conversion::Files(
                    pages.into_iter().map(|p| (p.file_name, p.jpeg)).collect(),
                )),
                Err(e) => Err(e.to_string()),
            };
        }
        let image = matches!(
            image::guess_format(bytes),
            Ok(image::ImageFormat::Jpeg | image::ImageFormat::Png)
        );
        if !image && !photo::is_heic(bytes) {
            return Ok(Conversion::Unchanged);
        }
        match photo::convert_photo(bytes, &photo::NoHeicDecoder) {
            Ok(photo::Converted::Unchanged) => Ok(Conversion::Unchanged),
            Ok(photo::Converted::Jpeg(jpeg)) => {
                Ok(Conversion::Files(vec![(format!("{stem}.jpg"), jpeg)]))
            }
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Whether a file written into `dir` is converted: `dir` is the folder of the role `inbox` and
/// `inbox.convert` is on.
fn converts(root: &Path, config: &Config, dir: &Path) -> bool {
    if !config.inbox_convert() {
        return false;
    }
    let Some(inbox) = config.role_folder("inbox") else {
        return false;
    };
    let Ok(canon_root) = canonical_root(root) else {
        return false;
    };
    dunce::canonicalize(canon_root.join(inbox)).is_ok_and(|inbox| inbox == dir)
}

/// Writes `bytes` as `name` (numbered when taken) into the attachment folder of `note`; into the
/// inbox a photo or a scan is converted first (#949).
pub fn save_bytes(root: &Path, note: &Path, name: &str, bytes: &[u8]) -> Result<Attached, String> {
    save_bytes_with(root, note, name, bytes, &InboxConverter)
}

fn save_bytes_with(
    root: &Path,
    note: &Path,
    name: &str,
    bytes: &[u8],
    converter: &dyn Converter,
) -> Result<Attached, String> {
    let name = file_name(name)?;
    let dir = target_folder(root, note)?;
    let config = Config::load(root);
    if converts(root, &config, &dir) {
        return write_converted(root, &dir, &name, bytes, &config, converter);
    }
    store(root, &dir, &name, |file| file.write_all(bytes)).map(Attached::one)
}

/// The inbox of a vault without the role `inbox`.
const DEFAULT_INBOX: &str = "Inbox";

/// Writes `bytes` as `name` (numbered when taken) into the folder of the role `inbox`, else
/// `Inbox/`, created when missing; a photo or a scan is converted first while `inbox.convert` is
/// on (#1396), in the fallback folder too.
pub fn save_to_inbox(root: &Path, name: &str, bytes: &[u8]) -> Result<Attached, String> {
    save_to_inbox_with(root, name, bytes, &InboxConverter)
}

fn save_to_inbox_with(
    root: &Path,
    name: &str,
    bytes: &[u8],
    converter: &dyn Converter,
) -> Result<Attached, String> {
    let name = file_name(name)?;
    let config = Config::load(root);
    let folder = config.role_folder("inbox");
    let dir = vault_folder(root, folder.as_deref().unwrap_or(DEFAULT_INBOX))?;
    if config.inbox_convert() {
        return write_converted(root, &dir, &name, bytes, &config, converter);
    }
    store(root, &dir, &name, |file| file.write_all(bytes)).map(Attached::one)
}

/// Brings `source` into the vault: a file that already lies in the vault is not copied and its
/// vault-relative path is returned; any other file is copied into the attachment folder of `note`,
/// into the inbox converted (#949). The source itself is only read.
pub fn import_file(root: &Path, note: &Path, source: &Path) -> Result<Attached, String> {
    import_file_with(root, note, source, &InboxConverter)
}

fn import_file_with(
    root: &Path,
    note: &Path,
    source: &Path,
    converter: &dyn Converter,
) -> Result<Attached, String> {
    let canon_root = canonical_root(root)?;
    let canon = dunce::canonicalize(source).map_err(|e| format!("{}: {e}", source.display()))?;
    if !canon.is_file() {
        return Err(format!("not a file: {}", source.display()));
    }
    if canon.starts_with(&canon_root) {
        return relative_to(root, &canon).map(Attached::one);
    }
    let name = file_name(&source.to_string_lossy())?;
    let dir = target_folder(root, note)?;
    let config = Config::load(root);
    if converts(root, &config, &dir) {
        let bytes = fs::read(&canon).map_err(|e| format!("{}: {e}", source.display()))?;
        return write_converted(root, &dir, &name, &bytes, &config, converter);
    }
    store(root, &dir, &name, |file| {
        let mut from = fs::File::open(&canon)?;
        std::io::copy(&mut from, file).map(|_| ())
    })
    .map(Attached::one)
}

/// Writes the conversion of `bytes` instead of them. A file the converter leaves alone is written
/// as it is; a failed conversion (or a failed write of a converted file) writes the original and
/// says why, so the file is never lost.
fn write_converted(
    root: &Path,
    dir: &Path,
    name: &str,
    bytes: &[u8],
    config: &Config,
    converter: &dyn Converter,
) -> Result<Attached, String> {
    let original = || store(root, dir, name, |file| file.write_all(bytes));
    let warning = match converter.convert(name, bytes, config.language().as_deref()) {
        Ok(Conversion::Unchanged) => return original().map(Attached::one),
        Ok(Conversion::Files(files)) => {
            let mut paths = Vec::with_capacity(files.len());
            let mut failed = None;
            for (file_name, data) in &files {
                match store(root, dir, file_name, |file| file.write_all(data)) {
                    Ok(path) => paths.push(path),
                    Err(e) => {
                        failed = Some(e);
                        break;
                    }
                }
            }
            let Some(e) = failed else {
                return Ok(Attached {
                    paths,
                    warning: None,
                });
            };
            let canon_root = canonical_root(root)?;
            for path in &paths {
                let _ = fs::remove_file(canon_root.join(path));
            }
            e
        }
        Err(e) => e,
    };
    log::warn!("{name} was not converted: {warning}; written as it is");
    Ok(Attached {
        paths: vec![original()?],
        warning: Some(warning),
    })
}

/// Writes a new file `name` (numbered when taken) into `dir`; returns its vault-relative path.
fn store(
    root: &Path,
    dir: &Path,
    name: &str,
    write: impl Fn(&mut fs::File) -> std::io::Result<()>,
) -> Result<String, String> {
    let name = file_name(name)?;
    let mut candidate = unique_name(&name, |n| dir.join(n).exists());
    loop {
        let target = dir.join(&candidate);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut file) => {
                if let Err(e) = write(&mut file) {
                    drop(file);
                    let _ = fs::remove_file(&target);
                    return Err(format!("{candidate}: {e}"));
                }
                return relative_to(root, &target);
            }
            // Someone created the name since the check: take the next number.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                candidate = unique_name(&name, |n| dir.join(n).exists() || n == candidate);
            }
            Err(e) => return Err(format!("{candidate}: {e}")),
        }
    }
}

#[cfg(test)]
mod config_tests;
#[cfg(test)]
mod tests;
