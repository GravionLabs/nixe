use std::fs;

use super::*;
use crate::test_dir::TestDir;

/// The URI path of `file`, as `convertFileSrc` writes it.
fn uri(file: &Path) -> String {
    let path = file.to_string_lossy();
    let encoded = percent_encoding::utf8_percent_encode(&path, percent_encoding::NON_ALPHANUMERIC);
    format!("/{encoded}")
}

#[test]
fn a_loose_note_serves_its_images_and_no_hidden_file() {
    let dir = TestDir::new("nixe-asset-");
    for folder in ["img", ".ssh", ".attachments"] {
        fs::create_dir_all(dir.join(folder)).unwrap();
    }
    for file in [
        "note.md",
        "img/a b.svg",
        ".attachments/a.png",
        ".ssh/a.png",
        "img/.hidden.png",
        ".env",
    ] {
        fs::write(dir.join(file), "<svg/>").unwrap();
    }
    let access = Access::default();
    assert!(load(&access, &uri(&dir.join("img/a b.svg"))).is_none());
    access.grant(&dir.join("note.md"));
    let (bytes, mime) = load(&access, &uri(&dir.join("img/a b.svg"))).unwrap();
    assert_eq!(
        (bytes.as_slice(), mime.as_str()),
        (&b"<svg/>"[..], "image/svg+xml")
    );
    assert!(load(&access, &uri(&dir.join(".attachments/a.png"))).is_some());
    for hidden in [".ssh/a.png", "img/.hidden.png", ".env"] {
        assert!(load(&access, &uri(&dir.join(hidden))).is_none(), "{hidden}");
    }
}

#[test]
fn a_network_path_and_a_folder_are_refused() {
    let dir = TestDir::new("nixe-asset-unc-");
    let access = Access::default();
    access.grant(&dir);
    assert!(load(&access, &uri(&dir)).is_none());
    for path in ["\\??\\UNC\\host\\share\\x.png", "//host/share/x.png"] {
        assert!(load(&access, &uri(Path::new(path))).is_none(), "{path}");
    }
}

#[test]
fn a_refusal_has_no_body() {
    let refused = response(None);
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    assert!(refused.body().is_empty());
}
