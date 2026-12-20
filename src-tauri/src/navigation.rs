//! The windows of the app show the app and nothing else: a link, form or redirect of note content
//! never loads another page into them.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

/// The windows that hold the app; a window that renders a saved link loads remote pages.
const APP_WINDOWS: [&str; 2] = ["main", "capture"];

/// Refuses every navigation of an app window that would leave the app.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev = webview.config().build.dev_url.as_ref();
            let dev = dev.filter(|_| tauri::is_dev());
            let allowed = !APP_WINDOWS.contains(&webview.label()) || is_app_url(url, dev);
            if !allowed {
                log::warn!("navigation to a {} URL refused", url.scheme());
            }
            allowed
        })
        .build()
}

/// Whether `url` is the app: its own origin, the dev server, or a frame the app fills itself
/// (`about:srcdoc` of the print export, `blob:` of the EPUB reader).
fn is_app_url(url: &Url, dev: Option<&Url>) -> bool {
    match url.scheme() {
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "blob" => Url::parse(url.path()).is_ok_and(|inner| is_app_origin(&inner, dev)),
        _ => is_app_origin(url, dev),
    }
}

fn is_app_origin(url: &Url, dev: Option<&Url>) -> bool {
    // Windows and Android serve the app over HTTP; elsewhere that host would be a local server.
    let bundled = if cfg!(any(windows, target_os = "android")) {
        matches!(url.scheme(), "http" | "https")
            && url.host_str() == Some("tauri.localhost")
            && url.port().is_none()
    } else {
        url.scheme() == "tauri" && url.host_str() == Some("localhost")
    };
    bundled
        || dev.is_some_and(|dev| {
            url.scheme() == dev.scheme()
                && url.host_str() == dev.host_str()
                && url.port_or_known_default() == dev.port_or_known_default()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Url;

    fn allowed(url: &str, dev: Option<&str>) -> bool {
        let dev = dev.map(|u| Url::parse(u).unwrap());
        is_app_url(&Url::parse(url).unwrap(), dev.as_ref())
    }

    #[test]
    fn the_app_itself_and_its_frames_load() {
        #[cfg(not(any(windows, target_os = "android")))]
        assert!(allowed("tauri://localhost/index.html#capture", None));
        assert!(allowed("about:blank", None));
        assert!(allowed("about:srcdoc", None));
        #[cfg(not(any(windows, target_os = "android")))]
        assert!(allowed("blob:tauri://localhost/0b6a", None));
        #[cfg(any(windows, target_os = "android"))]
        {
            assert!(allowed("http://tauri.localhost/index.html", None));
            assert!(allowed("blob:http://tauri.localhost/0b6a", None));
        }
    }

    #[test]
    fn the_dev_server_loads_only_when_it_is_the_app() {
        let dev = Some("http://localhost:1420");
        assert!(allowed("http://localhost:1420/", dev));
        assert!(allowed("blob:http://localhost:1420/0b6a", dev));
        assert!(!allowed("http://localhost:1421/", dev));
        assert!(!allowed("http://localhost:1420/", None));
    }

    #[test]
    fn nothing_else_loads() {
        for url in [
            "https://example.com/",
            "http://localhost/",
            "http://tauri.localhost.example.com/",
            "http://tauri.localhost:8080/",
            "tauri://example.com/",
            "asset://localhost/%2Fhome%2Fx.html",
            "http://asset.localhost/x.html",
            "data:text/html,x",
            "file:///etc/hosts",
            "blob:https://example.com/0b6a",
            "about:config",
        ] {
            assert!(!allowed(url, None), "{url}");
        }
    }
}
