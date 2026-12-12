//! Attachments of the editor (#81): pasted images and dropped files are copied into the attachment
//! folder of `.nixe/config.json` (the role `attachments`) or `.obsidian/app.json` (`attachmentFolderPath`), all confined to the vault root.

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

/// The attachment folder with its source: the role `attachments` of `.nixe/config.json`, else
/// `attachmentFolderPath` of `.obsidian/app.json` as written there.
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
/// `attachmentFolderPath` is `/` or missing for the vault root, `./` for the folder of the note,
/// `./sub` for a subfolder of it, and any other value for a fixed folder.
pub fn attachment_folder(root: &Path, note_dir: &str) -> String {
    if let Some(folder) = Config::load(root).attachment_folder() {
        return folder;
    }
    let setting = obsidian_setting(root).unwrap_or_default();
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
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn only(attached: Attached) -> String {
        assert_eq!(attached.warning, None);
        let [path] = <[String; 1]>::try_from(attached.paths).expect("one path");
        path
    }

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-attach-{name}-"))
    }

    fn setting(root: &Path, json: &str) {
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), json).unwrap();
    }

    #[test]
    fn the_folder_defaults_to_the_vault_root() {
        let root = tmp("default");
        assert_eq!(attachment_folder(&root, "Notes"), "");
        setting(&root, "not json");
        assert_eq!(attachment_folder(&root, "Notes"), "");
        setting(&root, r#"{"attachmentFolderPath":"/"}"#);
        assert_eq!(attachment_folder(&root, "Notes"), "");
        setting(&root, r#"{"attachmentFolderPath":""}"#);
        assert_eq!(attachment_folder(&root, "Notes"), "");
    }

    #[test]
    fn a_fixed_folder_ignores_the_note() {
        let root = tmp("fixed");
        setting(&root, r#"{"attachmentFolderPath":"/Assets/Img/"}"#);
        assert_eq!(attachment_folder(&root, "Notes/Deep"), "Assets/Img");
        setting(&root, r#"{"attachmentFolderPath":"Assets"}"#);
        assert_eq!(attachment_folder(&root, ""), "Assets");
    }

    #[test]
    fn the_same_folder_and_subfolders_follow_the_note() {
        let root = tmp("relative");
        setting(&root, r#"{"attachmentFolderPath":"./"}"#);
        assert_eq!(attachment_folder(&root, "Notes/Deep"), "Notes/Deep");
        assert_eq!(attachment_folder(&root, ""), "");
        setting(&root, r#"{"attachmentFolderPath":"./attachments"}"#);
        assert_eq!(
            attachment_folder(&root, "Notes/Deep"),
            "Notes/Deep/attachments"
        );
        assert_eq!(attachment_folder(&root, ""), "attachments");
        setting(&root, r#"{"attachmentFolderPath":".\\files\\img"}"#);
        assert_eq!(attachment_folder(&root, "A"), "A/files/img");
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let taken = |names: &'static [&'static str]| move |n: &str| names.contains(&n);
        assert_eq!(unique_name("a.png", taken(&[])), "a.png");
        assert_eq!(unique_name("a.png", taken(&["a.png"])), "a 1.png");
        assert_eq!(
            unique_name("a.png", taken(&["a.png", "a 1.png"])),
            "a 2.png"
        );
        assert_eq!(unique_name("a", taken(&["a"])), "a 1");
        assert_eq!(unique_name(".env", taken(&[".env"])), ".env 1");
    }

    #[test]
    fn pasted_bytes_land_in_the_folder_and_never_overwrite() {
        let root = tmp("save");
        setting(&root, r#"{"attachmentFolderPath":"Assets"}"#);
        fs::create_dir_all(root.join("Notes")).unwrap();
        let note = root.join("Notes/n.md");
        fs::write(&note, "").unwrap();
        let first = save_bytes(&root, &note, "Pasted image 1.png", b"one")
            .map(only)
            .unwrap();
        let second = save_bytes(&root, &note, "Pasted image 1.png", b"two")
            .map(only)
            .unwrap();
        assert_eq!(first, "Assets/Pasted image 1.png");
        assert_eq!(second, "Assets/Pasted image 1 1.png");
        assert_eq!(fs::read(root.join(&first)).unwrap(), b"one");
        assert_eq!(fs::read(root.join(&second)).unwrap(), b"two");
    }

    #[test]
    fn a_note_subfolder_is_created_next_to_the_note() {
        let root = tmp("sub");
        setting(&root, r#"{"attachmentFolderPath":"./att"}"#);
        fs::create_dir_all(root.join("Notes")).unwrap();
        let note = root.join("Notes/n.md");
        let path = save_bytes(&root, &note, "x.png", b"x").map(only).unwrap();
        assert_eq!(path, "Notes/att/x.png");
        assert!(root.join(&path).is_file());
    }

    #[test]
    fn a_name_cannot_leave_the_folder() {
        let root = tmp("name");
        let note = root.join("n.md");
        assert!(save_bytes(&root, &note, "..", b"x").is_err());
        assert!(save_bytes(&root, &note, "", b"x").is_err());
        let path = save_bytes(&root, &note, "../../evil.png", b"x")
            .map(only)
            .unwrap();
        assert_eq!(path, "evil.png");
    }

    #[test]
    fn a_fixed_folder_cannot_lead_out_of_the_vault() {
        let root = tmp("escape");
        setting(&root, r#"{"attachmentFolderPath":"../outside"}"#);
        let note = root.join("n.md");
        assert!(save_bytes(&root, &note, "x.png", b"x").is_err());
    }

    #[test]
    fn a_dropped_file_is_copied_with_its_name() {
        let root = tmp("drop-in");
        let other = tmp("drop-out");
        fs::write(other.join("doc.pdf"), b"pdf").unwrap();
        let note = root.join("n.md");
        let first = import_file(&root, &note, &other.join("doc.pdf"))
            .map(only)
            .unwrap();
        let second = import_file(&root, &note, &other.join("doc.pdf"))
            .map(only)
            .unwrap();
        assert_eq!(first, "doc.pdf");
        assert_eq!(second, "doc 1.pdf");
        assert_eq!(fs::read(root.join(&first)).unwrap(), b"pdf");
    }

    #[test]
    fn a_dropped_file_inside_the_vault_is_not_copied() {
        let root = tmp("drop-vault");
        setting(&root, r#"{"attachmentFolderPath":"Assets"}"#);
        fs::create_dir_all(root.join("Pics")).unwrap();
        fs::write(root.join("Pics/a.png"), b"a").unwrap();
        let note = root.join("n.md");
        let path = import_file(&root, &note, &root.join("Pics/a.png"))
            .map(only)
            .unwrap();
        assert_eq!(path, "Pics/a.png");
        assert!(!root.join("Assets").exists());
    }

    #[test]
    fn a_folder_cannot_be_dropped() {
        let root = tmp("drop-dir");
        let other = tmp("drop-dir-out");
        assert!(import_file(&root, &root.join("n.md"), &other).is_err());
    }

    /// A converter that answers with `result` and counts its calls.
    struct Fake {
        result: fn(&str, &[u8]) -> Result<Conversion, String>,
        calls: std::cell::Cell<usize>,
    }

    impl Fake {
        fn new(result: fn(&str, &[u8]) -> Result<Conversion, String>) -> Self {
            Fake {
                result,
                calls: std::cell::Cell::new(0),
            }
        }
    }

    impl Converter for Fake {
        fn convert(
            &self,
            name: &str,
            bytes: &[u8],
            _language: Option<&str>,
        ) -> Result<Conversion, String> {
            self.calls.set(self.calls.get() + 1);
            (self.result)(name, bytes)
        }
    }

    fn shrink() -> Fake {
        Fake::new(|name, _| {
            Ok(Conversion::Files(vec![(
                format!("{}.jpg", stem_of(name)),
                b"small".to_vec(),
            )]))
        })
    }

    /// A vault whose attachments of a note in `Inbox/` land next to it, so `Inbox/` is the target.
    fn inbox_vault(name: &str, extra: &str) -> (TestDir, PathBuf) {
        let root = tmp(name);
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(".nixe/config.json"),
            format!(r#"{{"folders":{{"inbox":"Inbox","attachments":"Inbox"}}{extra}}}"#),
        )
        .unwrap();
        fs::create_dir_all(root.join("Inbox")).unwrap();
        let note = root.join("Inbox/n.md");
        (root, note)
    }

    fn files_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_photo_pasted_into_the_inbox_is_written_converted() {
        let (root, note) = inbox_vault("inbox-paste", "");
        let fake = shrink();
        let attached = save_bytes_with(&root, &note, "Pasted image 1.png", b"big", &fake).unwrap();
        assert_eq!(attached.paths, ["Inbox/Pasted image 1.jpg"]);
        assert_eq!(attached.warning, None);
        assert_eq!(
            fs::read(root.join("Inbox/Pasted image 1.jpg")).unwrap(),
            b"small"
        );
        assert_eq!(files_in(&root.join("Inbox")), ["Pasted image 1.jpg"]);
    }

    #[test]
    fn a_scan_dropped_into_the_inbox_becomes_one_file_per_page_and_its_source_stays() {
        let (root, note) = inbox_vault("inbox-scan", "");
        let outside = tmp("inbox-scan-out");
        fs::write(outside.join("Scan.pdf"), b"%PDF-scan").unwrap();
        let fake = Fake::new(|_, _| {
            Ok(Conversion::Files(vec![
                ("Scan – Page 01.jpg".into(), b"one".to_vec()),
                ("Scan – Page 02.jpg".into(), b"two".to_vec()),
            ]))
        });
        let attached = import_file_with(&root, &note, &outside.join("Scan.pdf"), &fake).unwrap();
        assert_eq!(
            attached.paths,
            ["Inbox/Scan – Page 01.jpg", "Inbox/Scan – Page 02.jpg"]
        );
        assert_eq!(
            files_in(&root.join("Inbox")),
            ["Scan – Page 01.jpg", "Scan – Page 02.jpg"]
        );
        assert_eq!(files_in(&outside), ["Scan.pdf"]);
        assert_eq!(fs::read(outside.join("Scan.pdf")).unwrap(), b"%PDF-scan");
    }

    #[test]
    fn a_file_the_converter_leaves_alone_is_written_unchanged() {
        let (root, note) = inbox_vault("inbox-unchanged", "");
        let fake = Fake::new(|_, _| Ok(Conversion::Unchanged));
        let path = only(save_bytes_with(&root, &note, "small.jpg", b"small", &fake).unwrap());
        assert_eq!(path, "Inbox/small.jpg");
        assert_eq!(fs::read(root.join(path)).unwrap(), b"small");
        assert_eq!(fake.calls.get(), 1);
    }

    #[test]
    fn another_folder_than_the_inbox_is_written_as_before() {
        let root = tmp("inbox-other");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(".nixe/config.json"),
            r#"{"folders":{"inbox":"Inbox","attachments":"Assets"}}"#,
        )
        .unwrap();
        fs::create_dir_all(root.join("Inbox")).unwrap();
        let note = root.join("Inbox/n.md");
        let outside = tmp("inbox-other-out");
        fs::write(outside.join("photo.png"), b"big").unwrap();
        let fake = shrink();
        let pasted = only(save_bytes_with(&root, &note, "p.png", b"big", &fake).unwrap());
        let dropped =
            only(import_file_with(&root, &note, &outside.join("photo.png"), &fake).unwrap());
        assert_eq!(
            (pasted.as_str(), dropped.as_str()),
            ("Assets/p.png", "Assets/photo.png")
        );
        assert_eq!(fs::read(root.join(dropped)).unwrap(), b"big");
        assert_eq!(fake.calls.get(), 0);
    }

    #[test]
    fn a_vault_without_an_inbox_role_converts_nothing() {
        let root = tmp("inbox-none");
        let fake = shrink();
        let path =
            only(save_bytes_with(&root, &root.join("n.md"), "p.png", b"big", &fake).unwrap());
        assert_eq!(path, "p.png");
        assert_eq!(fake.calls.get(), 0);
    }

    #[test]
    fn inbox_convert_false_writes_every_file_unchanged() {
        let (root, note) = inbox_vault("inbox-off", r#","inbox":{"convert":false}"#);
        let outside = tmp("inbox-off-out");
        fs::write(outside.join("photo.png"), b"big").unwrap();
        let fake = shrink();
        let pasted = only(save_bytes_with(&root, &note, "p.png", b"big", &fake).unwrap());
        let dropped =
            only(import_file_with(&root, &note, &outside.join("photo.png"), &fake).unwrap());
        assert_eq!(
            (pasted.as_str(), dropped.as_str()),
            ("Inbox/p.png", "Inbox/photo.png")
        );
        assert_eq!(fake.calls.get(), 0);
    }

    #[test]
    fn a_conversion_error_writes_the_original_and_says_why() {
        let (root, note) = inbox_vault("inbox-error", "");
        let outside = tmp("inbox-error-out");
        fs::write(outside.join("photo.heic"), b"heic").unwrap();
        let fake = Fake::new(|_, _| Err("no HEIC decoder".into()));
        let pasted = save_bytes_with(&root, &note, "p.png", b"big", &fake).unwrap();
        assert_eq!(pasted.paths, ["Inbox/p.png"]);
        assert_eq!(pasted.warning.as_deref(), Some("no HEIC decoder"));
        assert_eq!(fs::read(root.join("Inbox/p.png")).unwrap(), b"big");
        let dropped = import_file_with(&root, &note, &outside.join("photo.heic"), &fake).unwrap();
        assert_eq!(dropped.paths, ["Inbox/photo.heic"]);
        assert!(dropped.warning.is_some());
        assert_eq!(fs::read(outside.join("photo.heic")).unwrap(), b"heic");
    }

    #[test]
    fn a_failed_write_of_a_converted_file_keeps_the_original_and_nothing_else() {
        let (root, note) = inbox_vault("inbox-write-fails", "");
        let fake = Fake::new(|_, _| {
            Ok(Conversion::Files(vec![
                ("a – Page 01.jpg".into(), b"one".to_vec()),
                ("..".into(), b"two".to_vec()),
            ]))
        });
        let attached = save_bytes_with(&root, &note, "a.pdf", b"%PDF-a", &fake).unwrap();
        assert_eq!(attached.paths, ["Inbox/a.pdf"]);
        assert!(attached.warning.is_some());
        assert_eq!(files_in(&root.join("Inbox")), ["a.pdf"]);
    }

    #[test]
    fn a_dropped_file_inside_the_vault_is_not_converted() {
        let (root, note) = inbox_vault("inbox-in-vault", "");
        fs::write(root.join("Inbox/big.png"), b"big").unwrap();
        let fake = shrink();
        let path =
            only(import_file_with(&root, &note, &root.join("Inbox/big.png"), &fake).unwrap());
        assert_eq!(path, "Inbox/big.png");
        assert_eq!(fake.calls.get(), 0);
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let image = image::RgbImage::from_fn(width, height, |x, y| {
            image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x * y) % 239) as u8])
        });
        let mut out = std::io::Cursor::new(Vec::new());
        image.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn the_inbox_converter_shrinks_a_large_photo_and_leaves_the_rest() {
        let converter = InboxConverter;
        let Conversion::Files(files) = converter
            .convert("IMG 1.png", &png(2400, 1200), None)
            .unwrap()
        else {
            panic!("a large photo is converted");
        };
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].0, "IMG 1.jpg");
        let jpeg = image::load_from_memory(&files[0].1).unwrap();
        assert_eq!((jpeg.width(), jpeg.height()), (2000, 1000));
        assert_eq!(
            converter.convert("small.png", &png(40, 30), None),
            Ok(Conversion::Unchanged)
        );
        assert_eq!(
            converter.convert("notes.txt", b"plain text", None),
            Ok(Conversion::Unchanged)
        );
        assert!(converter.convert("broken.pdf", b"not a pdf", None).is_err());
        assert!(converter
            .convert(
                "photo.heic",
                &{
                    let mut b = vec![0, 0, 0, 24];
                    b.extend_from_slice(b"ftypheic");
                    b.extend_from_slice(&[0; 12]);
                    b
                },
                None
            )
            .is_err());
    }

    fn with_config(name: &str, json: &str) -> TestDir {
        let root = tmp(name);
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(root.join(".nixe/config.json"), json).unwrap();
        root
    }

    #[test]
    fn a_photo_goes_converted_into_the_folder_of_the_inbox_role() {
        let root = with_config("photo-role", r#"{"folders":{"inbox":"00 In/New"}}"#);
        let fake = shrink();
        let path = only(save_to_inbox_with(&root, "Photo 1.jpg", b"big", &fake).unwrap());
        assert_eq!(path, "00 In/New/Photo 1.jpg");
        assert_eq!(fs::read(root.join(path)).unwrap(), b"small");
        assert_eq!(fake.calls.get(), 1);
        assert!(!root.join("Inbox").exists());
    }

    #[test]
    fn a_photo_without_an_inbox_role_goes_converted_into_a_new_inbox_folder() {
        let root = tmp("photo-fallback");
        let fake = shrink();
        let path = only(save_to_inbox_with(&root, "Photo 1.jpg", b"big", &fake).unwrap());
        assert_eq!(path, "Inbox/Photo 1.jpg");
        assert_eq!(fs::read(root.join(path)).unwrap(), b"small");
        assert_eq!(fake.calls.get(), 1);
    }

    #[test]
    fn a_photo_is_kept_as_it_is_while_the_inbox_conversion_is_off() {
        let root = with_config("photo-off", r#"{"inbox":{"convert":false}}"#);
        let fake = shrink();
        let path = only(save_to_inbox_with(&root, "Photo 1.jpg", b"big", &fake).unwrap());
        assert_eq!(fs::read(root.join(path)).unwrap(), b"big");
        assert_eq!(fake.calls.get(), 0);
    }

    #[test]
    fn a_taken_photo_name_is_numbered_converted_or_not() {
        let root = tmp("photo-number");
        let save =
            |fake: &Fake| only(save_to_inbox_with(&root, "Photo 1.jpg", b"x", fake).unwrap());
        assert_eq!(save(&shrink()), "Inbox/Photo 1.jpg");
        assert_eq!(save(&shrink()), "Inbox/Photo 1 1.jpg");
        let unchanged = Fake::new(|_, _| Ok(Conversion::Unchanged));
        assert_eq!(save(&unchanged), "Inbox/Photo 1 2.jpg");
    }

    #[test]
    fn a_photo_the_converter_cannot_read_is_kept_with_a_warning() {
        let root = tmp("photo-fail");
        let fake = Fake::new(|_, _| Err("no HEIC decoder".into()));
        let attached = save_to_inbox_with(&root, "Photo 1.jpg", b"heic", &fake).unwrap();
        assert_eq!(attached.paths, ["Inbox/Photo 1.jpg"]);
        assert_eq!(attached.warning.as_deref(), Some("no HEIC decoder"));
        assert_eq!(fs::read(root.join("Inbox/Photo 1.jpg")).unwrap(), b"heic");
    }

    #[test]
    fn a_photo_cannot_leave_the_inbox() {
        let root = tmp("photo-name");
        assert!(save_to_inbox(&root, "..", b"x").is_err());
        let path = only(save_to_inbox(&root, "../../evil.txt", b"x").unwrap());
        assert_eq!(path, "Inbox/evil.txt");
    }
}
