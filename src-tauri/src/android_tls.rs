//! The certificate authorities of Git over HTTPS on Android (#1487).
//!
//! The vendored OpenSSL of `git2` does not know the CA store of Android, and it cannot use that
//! store as a directory: Android names the files by the old MD5 subject hash, OpenSSL 3 looks up
//! the SHA-1 one. So the certificates are joined into one bundle, which libgit2 reads as a file.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine as _};

/// The CA directories of Android, the preferred one first (Conscrypt's APEX since Android 14).
const DIRECTORIES: [&str; 2] = [
    "/apex/com.android.conscrypt/cacerts",
    "/system/etc/security/cacerts",
];

const BUNDLE_FILE: &str = "cacerts.pem";
const BEGIN: &str = "-----BEGIN CERTIFICATE-----";
const END: &str = "-----END CERTIFICATE-----";

pub fn source_directory(exists: impl Fn(&Path) -> bool) -> Option<&'static Path> {
    DIRECTORIES
        .into_iter()
        .map(Path::new)
        .find(|dir| exists(dir))
}

/// Whether `der` is exactly one DER sequence, the outer shape of a certificate.
fn is_der_sequence(der: &[u8]) -> bool {
    let [0x30, first, rest @ ..] = der else {
        return false;
    };
    if *first < 0x80 {
        return rest.len() == usize::from(*first);
    }
    let octets = usize::from(*first & 0x7f);
    if !(1..=4).contains(&octets) || rest.len() < octets {
        return false;
    }
    let (length, content) = rest.split_at(octets);
    let length = length
        .iter()
        .fold(0usize, |n, b| (n << 8) | usize::from(*b));
    content.len() == length
}

/// The certificates of a PEM file as DER. Text outside the blocks is ignored (Android appends a
/// dump of the certificate), and so is a block that does not decode.
fn certificates(text: &str) -> Vec<Vec<u8>> {
    let mut found = Vec::new();
    let mut rest = text;
    while let Some((_, after)) = rest.split_once(BEGIN) {
        let Some((body, after)) = after.split_once(END) else {
            break;
        };
        let body: String = body.split_ascii_whitespace().collect();
        if let Ok(der) = STANDARD.decode(body) {
            if is_der_sequence(&der) {
                found.push(der);
            }
        }
        rest = after;
    }
    found
}

/// Writes the PEM certificates of the files in `dir` to `out` and returns how many there were.
/// A file that cannot be read or holds no certificate is skipped.
fn write_bundle(dir: &Path, out: &mut impl Write) -> io::Result<usize> {
    let mut files = fs::read_dir(dir)?
        .map(|entry| entry.map(|entry| entry.path()))
        .collect::<io::Result<Vec<PathBuf>>>()?;
    files.sort();
    let mut count = 0;
    for file in files {
        let Ok(bytes) = fs::read(&file) else { continue };
        for der in certificates(&String::from_utf8_lossy(&bytes)) {
            writeln!(out, "{BEGIN}")?;
            for line in STANDARD.encode(der).as_bytes().chunks(64) {
                out.write_all(line)?;
                out.write_all(b"\n")?;
            }
            writeln!(out, "{END}")?;
            count += 1;
        }
    }
    Ok(count)
}

/// Builds the bundle of `dir` as `cacerts.pem` in `app_data`, replacing the one of the last start
/// atomically. `None` without a certificate; nothing is written then.
pub fn build(dir: &Path, app_data: &Path) -> io::Result<Option<PathBuf>> {
    let mut bundle = Vec::new();
    if write_bundle(dir, &mut bundle)? == 0 {
        return Ok(None);
    }
    fs::create_dir_all(app_data)?;
    let target = app_data.join(BUNDLE_FILE);
    let temp = app_data.join(format!("{BUNDLE_FILE}.tmp"));
    let written = fs::File::create(&temp)
        .and_then(|mut file| {
            file.write_all(&bundle)?;
            file.sync_all()
        })
        .and_then(|()| fs::rename(&temp, &target));
    if let Err(e) = written {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    Ok(Some(target))
}

/// Builds the bundle of the system certificates in the app data directory and returns its path.
/// `None` when there is none; the reason is logged.
pub fn system_bundle(app_data: tauri::Result<PathBuf>) -> Option<PathBuf> {
    let Some(dir) = source_directory(Path::is_dir) else {
        log::warn!("no system certificate directory found: Git over HTTPS will fail");
        return None;
    };
    let app_data = app_data
        .inspect_err(|e| log::warn!("no app data directory for the certificate bundle: {e}"))
        .ok()?;
    build(dir, &app_data)
        .inspect_err(|e| log::warn!("certificate bundle not built from {}: {e}", dir.display()))
        .ok()?
        .or_else(|| {
            log::warn!("no certificate found in {}", dir.display());
            None
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pem(der: &[u8]) -> String {
        format!("{BEGIN}\n{}\n{END}\n", STANDARD.encode(der))
    }

    // The bundle does not look into a certificate beyond its outer DER sequence.
    const ONE: &[u8] = &[0x30, 0x03, 0x02, 0x01, 0x01];
    const TWO: &[u8] = &[0x30, 0x03, 0x02, 0x01, 0x02];

    #[test]
    fn the_apex_directory_wins() {
        assert_eq!(
            source_directory(|_| true),
            Some(Path::new("/apex/com.android.conscrypt/cacerts"))
        );
    }

    #[test]
    fn the_system_directory_otherwise() {
        let system = Path::new("/system/etc/security/cacerts");
        assert_eq!(source_directory(|dir| dir == system), Some(system));
    }

    #[test]
    fn no_directory() {
        assert_eq!(source_directory(|_| false), None);
    }

    #[test]
    fn the_bundle_holds_the_certificates_only() {
        let dir = tempfile::TempDir::new().unwrap();
        fs::write(
            dir.path().join("00673b5b.0"),
            format!("{}Certificate:\n    Data: a text dump\n", pem(ONE)),
        )
        .unwrap();
        fs::write(dir.path().join("02756ea4.0"), pem(TWO)).unwrap();
        fs::write(dir.path().join("README"), "not a certificate").unwrap();
        let mut out = Vec::new();
        assert_eq!(write_bundle(dir.path(), &mut out).unwrap(), 2);
        assert_eq!(
            String::from_utf8(out).unwrap(),
            format!("{}{}", pem(ONE), pem(TWO))
        );
    }

    #[test]
    fn broken_blocks_are_skipped() {
        let text = format!(
            "{BEGIN}\nnot base64!\n{END}\n{}{}{BEGIN}\nMAMC",
            pem(b"no DER"),
            pem(ONE)
        );
        assert_eq!(certificates(&text), [ONE.to_vec()]);
    }

    #[test]
    fn der_lengths() {
        let mut long = vec![0x30, 0x81, 0x80];
        long.extend([0; 0x80]);
        assert!(is_der_sequence(&long));
        assert!(!is_der_sequence(&long[..long.len() - 1]));
        assert!(!is_der_sequence(&[0x30, 0x80]));
        assert!(!is_der_sequence(&[0x30]));
    }

    #[test]
    fn an_empty_directory_gives_no_bundle() {
        let dir = tempfile::TempDir::new().unwrap();
        let data = tempfile::TempDir::new().unwrap();
        assert_eq!(build(dir.path(), data.path()).unwrap(), None);
        assert_eq!(fs::read_dir(data.path()).unwrap().count(), 0);
    }

    #[test]
    fn the_bundle_is_replaced_inside_the_app_data_directory() {
        let dir = tempfile::TempDir::new().unwrap();
        let data = tempfile::TempDir::new().unwrap();
        fs::write(dir.path().join("00673b5b.0"), pem(ONE)).unwrap();
        fs::write(data.path().join(BUNDLE_FILE), pem(TWO)).unwrap();
        let bundle = build(dir.path(), data.path()).unwrap().unwrap();
        assert_eq!(bundle, data.path().join(BUNDLE_FILE));
        assert_eq!(fs::read_to_string(&bundle).unwrap(), pem(ONE));
        // Only the bundle: the temp file was renamed.
        assert_eq!(fs::read_dir(data.path()).unwrap().count(), 1);
    }

    // `openssl` is a dev dependency on Linux only, where `git2` vendors it too.
    #[cfg(target_os = "linux")]
    mod verify {
        use super::*;
        use openssl::asn1::Asn1Time;
        use openssl::bn::BigNum;
        use openssl::ec::{EcGroup, EcKey};
        use openssl::hash::{hash, MessageDigest};
        use openssl::nid::Nid;
        use openssl::pkey::{PKey, Private};
        use openssl::ssl::{SslContext, SslMethod};
        use openssl::stack::Stack;
        use openssl::x509::extension::BasicConstraints;
        use openssl::x509::{X509Name, X509StoreContext, X509};

        fn key() -> PKey<Private> {
            let group = EcGroup::from_curve_name(Nid::X9_62_PRIME256V1).unwrap();
            PKey::from_ec_key(EcKey::generate(&group).unwrap()).unwrap()
        }

        fn name(common_name: &str) -> X509Name {
            let mut name = X509Name::builder().unwrap();
            name.append_entry_by_text("CN", common_name).unwrap();
            name.build()
        }

        fn certificate(
            subject: &str,
            public: &PKey<Private>,
            issuer: &str,
            signer: &PKey<Private>,
            ca: bool,
        ) -> X509 {
            let mut cert = X509::builder().unwrap();
            cert.set_version(2).unwrap();
            let serial = BigNum::from_u32(1).unwrap().to_asn1_integer().unwrap();
            cert.set_serial_number(&serial).unwrap();
            cert.set_subject_name(&name(subject)).unwrap();
            cert.set_issuer_name(&name(issuer)).unwrap();
            cert.set_pubkey(public).unwrap();
            cert.set_not_before(&Asn1Time::days_from_now(0).unwrap())
                .unwrap();
            cert.set_not_after(&Asn1Time::days_from_now(1).unwrap())
                .unwrap();
            if ca {
                let constraints = BasicConstraints::new().critical().ca().build().unwrap();
                cert.append_extension(constraints).unwrap();
            }
            cert.sign(signer, MessageDigest::sha256()).unwrap();
            cert.build()
        }

        /// The name of a CA file on Android: `X509_subject_name_hash_old`.
        fn old_hash_name(cert: &X509) -> String {
            let digest = hash(MessageDigest::md5(), &cert.subject_name().to_der().unwrap());
            let head: [u8; 4] = digest.unwrap()[..4].try_into().unwrap();
            format!("{:08x}.0", u32::from_le_bytes(head))
        }

        fn verifies(leaf: &X509, context: &SslContext) -> bool {
            X509StoreContext::new()
                .unwrap()
                .init(context.cert_store(), leaf, &Stack::new().unwrap(), |c| {
                    c.verify_cert()
                })
                .unwrap()
        }

        #[test]
        fn a_leaf_verifies_against_the_bundle() {
            let (ca_key, other_key, leaf_key) = (key(), key(), key());
            let ca = certificate("Test CA", &ca_key, "Test CA", &ca_key, true);
            let other = certificate("Other CA", &other_key, "Other CA", &other_key, true);
            let leaf = certificate("leaf", &leaf_key, "Test CA", &ca_key, false);
            let dir = tempfile::TempDir::new().unwrap();
            let data = tempfile::TempDir::new().unwrap();
            for cert in [&ca, &other] {
                fs::write(dir.path().join(old_hash_name(cert)), cert.to_pem().unwrap()).unwrap();
            }
            let bundle = build(dir.path(), data.path()).unwrap().unwrap();

            // `SSL_CTX_load_verify_locations` with a file, as libgit2 does it.
            let mut trusting = SslContext::builder(SslMethod::tls_client()).unwrap();
            trusting.set_ca_file(&bundle).unwrap();
            assert!(verifies(&leaf, &trusting.build()));

            let empty = SslContext::builder(SslMethod::tls_client()).unwrap();
            assert!(!verifies(&leaf, &empty.build()));
        }
    }
}
