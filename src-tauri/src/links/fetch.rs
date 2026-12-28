//! Fetching a page for `nixe clip` and for the links of the iOS share sheet, and turning its
//! bytes into text. The network sits behind [`fetch`]; [`super::clip_with`] and
//! [`super::share::drain_with`] take any function of that shape, so the tests use none.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

/// A page that does not answer within this time is not saved.
pub const FETCH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);
/// A page is read only up to here; a larger one is cut off, not refused.
pub const MAX_PAGE_BYTES: u64 = 5 * 1024 * 1024;

/// The DOM of a rendered page, when it is not larger than [`MAX_PAGE_BYTES`]; `Err` says why it
/// gives no reader text. A cut DOM is not used, unlike a cut fetch.
pub fn within_page_limit(html: String) -> Result<String, String> {
    if html.len() as u64 > MAX_PAGE_BYTES {
        return Err(format!(
            "the rendered page is larger than {} MiB",
            MAX_PAGE_BYTES / (1024 * 1024)
        ));
    }
    Ok(html)
}

/// A PDF or an image is stored unchanged up to here; a larger file is not stored.
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;

/// The extension of the file a `Content-Type` stands for (`application/pdf` and the images png,
/// jpeg, gif, webp and svg+xml); `None` for a page and every other type.
pub fn file_extension(content_type: Option<&str>) -> Option<&'static str> {
    let essence = content_type?.split(';').next()?.trim().to_ascii_lowercase();
    Some(match essence.as_str() {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        _ => return None,
    })
}

/// The bytes of a page and the `Content-Type` header that came with them.
#[derive(Debug, Clone, Default)]
pub struct Page {
    pub bytes: Vec<u8>,
    pub content_type: Option<String>,
}

/// What [`super::clip_with`] calls to get a page; the error is why it failed, as the note's
/// `fetch_error` and the answer of `nixe clip` show it.
pub type Fetcher<'a> = &'a dyn Fn(&str) -> Result<Page, String>;

/// A fetch of [`fetch_public`] follows at most this many redirects.
pub const MAX_PUBLIC_REDIRECTS: u32 = 5;

/// The page of an address the user gave: any host, also one of this machine or network.
pub fn fetch(url: &str) -> Result<Page, String> {
    read_page(&agent_config().build().into(), url)
}

/// The page of an address that an agent or a browser message gave (MCP `clip_link`, the browser
/// host): only public addresses, also for every redirect, else an error. Without a proxy, which
/// would resolve the name itself.
pub fn fetch_public(url: &str) -> Result<Page, String> {
    fetch_allowed(url, is_public)
}

fn agent_config() -> ureq::config::ConfigBuilder<ureq::typestate::AgentScope> {
    ureq::Agent::config_builder()
        .timeout_global(Some(FETCH_TIMEOUT))
        .http_status_as_error(true)
}

/// [`fetch_public`] with its rule for an address as `allow`, so the tests can name one.
fn fetch_allowed(url: &str, allow: fn(IpAddr) -> bool) -> Result<Page, String> {
    let config = agent_config()
        .proxy(None)
        .max_redirects(MAX_PUBLIC_REDIRECTS)
        .build();
    let agent = ureq::Agent::with_parts(config, DefaultConnector::default(), Filtered { allow });
    read_page(&agent, url)
}

/// The default resolver without the addresses that `allow` refuses. The connector connects only
/// to what it returns, and every redirect resolves again, so no second lookup can name another
/// address (DNS rebinding).
#[derive(Debug)]
struct Filtered {
    allow: fn(IpAddr) -> bool,
}

impl Resolver for Filtered {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let found = DefaultResolver::default().resolve(uri, config, timeout)?;
        let mut allowed = self.empty();
        for address in found.iter().filter(|a| (self.allow)(a.ip())) {
            allowed.push(*address);
        }
        if allowed.is_empty() {
            return Err(ureq::Error::Io(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "refused: not a public address",
            )));
        }
        Ok(allowed)
    }
}

/// True for an address of the public internet: not loopback, private, shared (CGNAT), link-local
/// (the metadata services), multicast, documentation or otherwise reserved.
fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(address: Ipv4Addr) -> bool {
    let [a, b, c, d] = address.octets();
    !matches!(
        (a, b, c),
        (0 | 10 | 127 | 224..=255, _, _)
            | (100, 64..=127, _)
            | (169, 254, _)
            | (172, 16..=31, _)
            | (192, 0, 0 | 2)
            | (192, 88, 99)
            | (192, 168, _)
            | (198, 18 | 19, _)
            | (198, 51, 100)
            | (203, 0, 113) // The platform service of Azure, inside public space.
    ) && [a, b, c, d] != [168, 63, 129, 16]
}

fn is_public_v6(address: Ipv6Addr) -> bool {
    if let Some(v4) = address.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    let s = address.segments();
    // NAT64 (`64:ff9b::/96`): how an IPv6-only network reaches an IPv4 address.
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        let [.., a, b, c, d] = address.octets();
        return is_public_v4(Ipv4Addr::new(a, b, c, d));
    }
    // Global unicast (`2000::/3`) without the protocol assignments (Teredo among them), 6to4 and
    // the documentation blocks.
    s[0] & 0xe000 == 0x2000
        && !(s[0] == 0x2001 && (s[1] < 0x0200 || s[1] == 0x0db8))
        && s[0] != 0x2002
        && !(s[0] == 0x3fff && s[1] < 0x1000)
}

fn read_page(agent: &ureq::Agent, url: &str) -> Result<Page, String> {
    use std::io::Read;
    let mut response = agent.get(url).call().map_err(|e| format!("{url}: {e}"))?;
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    // A file is read one byte past its limit, so that [`super::clip_with`] sees it is too large.
    let limit = if file_extension(content_type.as_deref()).is_some() {
        MAX_FILE_BYTES + 1
    } else {
        MAX_PAGE_BYTES
    };
    let mut bytes = Vec::new();
    response
        .body_mut()
        .as_reader()
        .take(limit)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("{url}: {e}"))?;
    Ok(Page {
        bytes,
        content_type,
    })
}

/// The value of `charset=` in a `Content-Type` header or a `<meta>` tag text.
fn charset_of(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let at = lower.find("charset")? + "charset".len();
    let rest = lower[at..].trim_start().strip_prefix('=')?.trim_start();
    let rest = rest.trim_start_matches(['"', '\'']);
    let name: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
        .collect();
    (!name.is_empty()).then_some(name)
}

/// The charset a page declares: the header wins, else a `<meta>` in the first kilobytes.
fn declared_charset(bytes: &[u8], content_type: Option<&str>) -> Option<String> {
    if let Some(cs) = content_type.and_then(charset_of) {
        return Some(cs);
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_ascii_lowercase();
    let mut rest = head.as_str();
    while let Some(at) = rest.find("<meta") {
        let tag = &rest[at..];
        let end = tag.find('>').unwrap_or(tag.len());
        if let Some(cs) = charset_of(&tag[..end]) {
            return Some(cs);
        }
        rest = &tag[end.min(tag.len())..];
    }
    None
}

/// The bytes of windows-1252 from 0x80 to 0x9F (the rest equals ISO-8859-1).
const WINDOWS_1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

fn single_byte(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| match b {
            0x80..=0x9f => WINDOWS_1252[usize::from(b - 0x80)],
            _ => char::from(b),
        })
        .collect()
}

/// The text of a page. UTF-8 (also with a BOM) is read as it is; a page that is not UTF-8 is
/// read as ISO-8859-1/windows-1252 when it declares that (or declares nothing and is not valid
/// UTF-8); any other declared charset is read as UTF-8 with replacement characters.
pub fn decode(bytes: &[u8], content_type: Option<&str>) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let declared = declared_charset(bytes, content_type);
    let latin = matches!(
        declared.as_deref(),
        Some(
            "iso-8859-1"
                | "iso8859-1"
                | "latin1"
                | "latin-1"
                | "windows-1252"
                | "cp1252"
                | "us-ascii"
                | "ascii"
                | "iso-8859-15"
        )
    );
    match std::str::from_utf8(bytes) {
        Ok(text) if !latin => text.to_string(),
        _ if latin => single_byte(bytes),
        Err(_) if declared.is_none() => single_byte(bytes),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// Answers every request on 127.0.0.1 with `head`; the count of the connections.
    fn serve(head: impl Fn(u16) -> String + Send + 'static) -> (String, u16, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let counted = hits.clone();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                counted.fetch_add(1, Ordering::SeqCst);
                let _ = stream.read(&mut [0u8; 2048]);
                let _ = write!(
                    stream,
                    "HTTP/1.1 {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    head(port)
                );
            }
        });
        (format!("http://127.0.0.1:{port}/"), port, hits)
    }

    /// Stands in for "public" in a test that has only addresses of this machine.
    fn only_127_0_0_1(address: IpAddr) -> bool {
        address == IpAddr::V4(Ipv4Addr::LOCALHOST)
    }

    #[test]
    fn public_addresses_and_no_others() {
        for public in [
            "1.1.1.1",
            "93.184.216.34",
            "172.32.0.1",
            "100.128.0.1",
            "2606:4700:4700::1111",
            "2a00:1450:4001::200e",
            "::ffff:1.1.1.1",
            "64:ff9b::101:101",
        ] {
            assert!(is_public(public.parse().unwrap()), "{public}");
        }
        for other in [
            "0.0.0.0",
            "127.0.0.1",
            "127.9.9.9",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "100.64.0.1",
            "100.100.100.200",
            "169.254.169.254",
            "168.63.129.16",
            "192.0.0.192",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "::127.0.0.1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "64:ff9b::a9fe:a9fe",
            "64:ff9b:1::1",
            "fc00::1",
            "fd00:ec2::254",
            "fe80::1",
            "ff02::1",
            "2001::1",
            "2001:db8::1",
            "2002:7f00:1::1",
            "3fff::1",
        ] {
            assert!(!is_public(other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn a_public_fetch_connects_to_no_address_of_this_machine() {
        let (url, port, hits) = serve(|_| "200 OK".into());
        for url in [
            url.clone(),
            format!("http://localhost:{port}/"),
            format!("http://[::1]:{port}/"),
            format!("http://[::ffff:127.0.0.1]:{port}/"),
            format!("http://user@127.0.0.1:{port}/"),
        ] {
            let error = fetch_public(&url).unwrap_err();
            assert!(error.contains("not a public address"), "{error}");
        }
        // Windows does not resolve an address written as one number, so its message differs.
        let error = fetch_public(&format!("http://2130706433:{port}/")).unwrap_err();
        if cfg!(not(windows)) {
            assert!(error.contains("not a public address"), "{error}");
        }
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        // The same address is fine for one the user gave.
        assert!(fetch(&url).is_ok());
    }

    #[test]
    fn a_redirect_is_checked_again() {
        let (url, _, hits) =
            serve(|port| format!("302 Found\r\nLocation: http://[::1]:{port}/secret"));
        let error = fetch_allowed(&url, only_127_0_0_1).unwrap_err();
        assert!(error.contains("not a public address"), "{error}");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn redirects_are_capped() {
        let (url, _, hits) = serve(|_| "302 Found\r\nLocation: /again".into());
        assert!(fetch_allowed(&url, only_127_0_0_1).is_err());
        assert_eq!(
            hits.load(Ordering::SeqCst),
            MAX_PUBLIC_REDIRECTS as usize + 1
        );
    }

    #[test]
    fn reads_the_charset_of_header_and_meta() {
        assert_eq!(
            charset_of("text/html; charset=\"ISO-8859-1\"").as_deref(),
            Some("iso-8859-1")
        );
        assert_eq!(charset_of("text/html"), None);
        assert_eq!(
            declared_charset(b"<meta charset=utf-8>", Some("text/html")).as_deref(),
            Some("utf-8")
        );
        assert_eq!(
            declared_charset(b"<meta charset=latin1>", Some("text/html; charset=utf-8")).as_deref(),
            Some("utf-8")
        );
    }

    #[test]
    fn knows_the_types_of_a_stored_file() {
        assert_eq!(file_extension(Some("application/pdf")), Some("pdf"));
        assert_eq!(file_extension(Some("Image/JPEG; q=1")), Some("jpg"));
        assert_eq!(file_extension(Some("image/svg+xml")), Some("svg"));
        assert_eq!(file_extension(Some("image/png")), Some("png"));
        assert_eq!(file_extension(Some("image/tiff")), None);
        assert_eq!(file_extension(Some("text/html")), None);
        assert_eq!(file_extension(None), None);
    }

    #[test]
    fn a_rendered_page_is_read_up_to_the_limit_of_a_page() {
        let at = "a".repeat(MAX_PAGE_BYTES as usize);
        assert_eq!(within_page_limit(at.clone()), Ok(at.clone()));
        assert_eq!(
            within_page_limit(at + "a"),
            Err("the rendered page is larger than 5 MiB".into())
        );
    }

    #[test]
    fn decodes_utf8_latin1_and_garbage() {
        assert_eq!(decode("Café".as_bytes(), None), "Café");
        assert_eq!(decode(b"\xEF\xBB\xBFabc", None), "abc");
        assert_eq!(
            decode(b"Caf\xe9 \x80", Some("text/html; charset=latin1")),
            "Café €"
        );
        // No declaration and not UTF-8: windows-1252 beats replacement characters.
        assert_eq!(decode(b"Caf\xe9", None), "Café");
        // Another declared charset that this build cannot read: no panic, no loss of ASCII.
        assert_eq!(
            decode(b"ab\xff", Some("text/html; charset=shift_jis")),
            "ab\u{fffd}"
        );
    }
}
