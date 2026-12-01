//! Reading a `.pdf` document for the PDF tab (#831): the WebView never opens the file itself. The
//! backend returns the bytes of a PDF that lies in a root of the open workspace or in the vault.
//! `pdf_print.rs` is the PDF export and unrelated.

use std::path::{Path, PathBuf};

use crate::rooted::{read_in_roots, Kind};

/// Largest PDF that is returned: a scanned book stays below it.
pub const MAX_BYTES: u64 = 200 * 1024 * 1024;

/// What `read_pdf` accepts.
const PDF: Kind = Kind {
    extension: "pdf",
    name: "a PDF",
    noun: "PDF",
    max_bytes: MAX_BYTES,
};

/// The bytes of the PDF `path`. The file must be a regular `.pdf` file whose canonical path
/// (symlinks resolved, so a link cannot lead out) lies below one of `roots`.
pub fn read_pdf(roots: &[PathBuf], path: &Path) -> Result<Vec<u8>, String> {
    read_in_roots(roots, path, &PDF)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-pdf-{name}-"))
    }

    #[test]
    fn returns_a_pdf_in_a_root() {
        let base = tmp("ok");
        fs::create_dir_all(base.join("root/assets")).unwrap();
        fs::write(base.join("root/assets/a.pdf"), b"%PDF-1.4 doc").unwrap();
        let got = read_pdf(&[base.join("root")], &base.join("root/assets/a.pdf")).unwrap();
        assert_eq!(got, b"%PDF-1.4 doc");
    }

    #[test]
    fn returns_the_sample_pdf_of_the_fixture_vault() {
        let vault = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/vault"));
        let got = read_pdf(&[vault.to_path_buf()], &vault.join("assets/doc.pdf")).unwrap();
        assert!(got.starts_with(b"%PDF-"));
    }

    #[test]
    fn accepts_any_of_several_roots_and_any_case_of_the_extension() {
        let base = tmp("several");
        fs::create_dir_all(base.join("a")).unwrap();
        fs::create_dir_all(base.join("b")).unwrap();
        fs::write(base.join("b/x.PDF"), b"x").unwrap();
        fs::write(base.join("b/y.Pdf"), b"y").unwrap();
        let roots = [base.join("a"), base.join("b")];
        assert_eq!(read_pdf(&roots, &base.join("b/x.PDF")).unwrap(), b"x");
        assert_eq!(read_pdf(&roots, &base.join("b/y.Pdf")).unwrap(), b"y");
    }

    #[test]
    fn refuses_a_file_outside_every_root() {
        let base = tmp("outside");
        fs::create_dir_all(base.join("root")).unwrap();
        fs::write(base.join("other.pdf"), b"x").unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("other.pdf")).unwrap_err();
        assert!(err.contains("outside"), "{err}");
        assert!(err.contains("Add folder to workspace"), "{err}");
        assert!(read_pdf(&[], &base.join("other.pdf")).is_err());
    }

    #[test]
    fn refuses_dot_dot_out_of_a_root() {
        let base = tmp("dotdot");
        fs::create_dir_all(base.join("root")).unwrap();
        fs::write(base.join("other.pdf"), b"x").unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("root/../other.pdf")).unwrap_err();
        assert!(err.contains("outside"), "{err}");
    }

    #[test]
    fn refuses_a_root_that_is_only_a_name_prefix() {
        let base = tmp("prefix");
        fs::create_dir_all(base.join("root")).unwrap();
        fs::create_dir_all(base.join("root-evil")).unwrap();
        fs::write(base.join("root-evil/a.pdf"), b"x").unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("root-evil/a.pdf")).unwrap_err();
        assert!(err.contains("outside"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symlink_out_of_a_root() {
        let base = tmp("symlink");
        fs::create_dir_all(base.join("root")).unwrap();
        fs::write(base.join("secret.pdf"), b"secret").unwrap();
        std::os::unix::fs::symlink(base.join("secret.pdf"), base.join("root/link.pdf")).unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("root/link.pdf")).unwrap_err();
        assert!(err.contains("outside"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_folder_symlink_out_of_a_root() {
        let base = tmp("dirlink");
        fs::create_dir_all(base.join("root")).unwrap();
        fs::create_dir_all(base.join("away")).unwrap();
        fs::write(base.join("away/a.pdf"), b"x").unwrap();
        std::os::unix::fs::symlink(base.join("away"), base.join("root/dir")).unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("root/dir/a.pdf")).unwrap_err();
        assert!(err.contains("outside"), "{err}");
    }

    #[test]
    fn refuses_a_file_over_the_limit() {
        let base = tmp("big");
        fs::create_dir_all(base.join("root")).unwrap();
        let file = fs::File::create(base.join("root/big.pdf")).unwrap();
        file.set_len(MAX_BYTES + 1).unwrap();
        let err = read_pdf(&[base.join("root")], &base.join("root/big.pdf")).unwrap_err();
        assert!(err.contains("PDF too large (limit 200 MB)"), "{err}");
        // Exactly at the limit is still returned (a sparse file, so the test stays cheap on disk).
        let file = fs::File::create(base.join("root/edge.pdf")).unwrap();
        file.set_len(MAX_BYTES).unwrap();
        let got = read_pdf(&[base.join("root")], &base.join("root/edge.pdf")).unwrap();
        assert_eq!(got.len() as u64, MAX_BYTES);
    }

    #[test]
    fn refuses_other_extensions_folders_and_missing_files() {
        let base = tmp("kinds");
        fs::create_dir_all(base.join("root/dir.pdf")).unwrap();
        fs::write(base.join("root/a.epub"), b"x").unwrap();
        fs::write(base.join("root/pdf"), b"x").unwrap();
        let roots = [base.join("root")];
        let err = read_pdf(&roots, &base.join("root/a.epub")).unwrap_err();
        assert!(err.contains("not a PDF file"), "{err}");
        assert!(read_pdf(&roots, &base.join("root/pdf")).is_err());
        let err = read_pdf(&roots, &base.join("root/dir.pdf")).unwrap_err();
        assert!(err.contains("not a regular file"), "{err}");
        assert!(read_pdf(&roots, &base.join("root/missing.pdf")).is_err());
    }
}
