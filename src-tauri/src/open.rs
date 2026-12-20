//! What a click on a link may hand to the system (GHSA-wx9j-gr79-wfmv). A note of a cloned vault
//! can link to any file next to it, so the core opens only what it confines and asks, or refuses,
//! before anything that could run.

use std::fs;
use std::path::Path;

use crate::access::{has_extension, DOCUMENT_EXTENSIONS};

/// Programs, scripts, shortcuts, installers and files that point the system somewhere else.
const RUNNABLE: &[&str] = &[
    "exe",
    "bat",
    "cmd",
    "com",
    "msi",
    "msp",
    "ps1",
    "psm1",
    "vbs",
    "vbe",
    "js",
    "jse",
    "mjs",
    "wsf",
    "wsh",
    "scr",
    "lnk",
    "url",
    "pif",
    "cpl",
    "hta",
    "reg",
    "jar",
    "jnlp",
    "app",
    "command",
    "sh",
    "bash",
    "zsh",
    "fish",
    "csh",
    "tool",
    "scpt",
    "scptd",
    "applescript",
    "workflow",
    "action",
    "terminal",
    "desktop",
    "appimage",
    "run",
    "bin",
    "deb",
    "rpm",
    "pkg",
    "mpkg",
    "dmg",
    "apk",
    "ipa",
    "py",
    "pyw",
    "rb",
    "pl",
    "php",
    "msc",
    "gadget",
    "inf",
    "scf",
    "settingcontent-ms",
    "appx",
    "msix",
    "application",
    "appref-ms",
    "library-ms",
    "search-ms",
    "searchconnector-ms",
    "website",
    "webloc",
    "inetloc",
    "fileloc",
    "mobileconfig",
    "configprofile",
];

/// Documents that carry script, so they ask although notes show them.
const SCRIPTABLE: &[&str] = &["svg"];

/// What happens to a file the webview wants to open with the app of the system.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OpenRule {
    /// A document: opened at once.
    Open,
    /// Anything else, also SVG and HTML, which carry scripts: the core asks first.
    Ask,
    /// A program, a script, a shortcut, an installer or a folder: never opened.
    Refuse,
}

/// The rule for the existing file at `real`, a canonical path, so a link is judged by its target.
pub(crate) fn open_rule(real: &Path) -> OpenRule {
    let Ok(metadata) = fs::metadata(real) else {
        return OpenRule::Refuse;
    };
    if !metadata.is_file() || has_extension(real, RUNNABLE) {
        return OpenRule::Refuse;
    }
    if has_extension(real, DOCUMENT_EXTENSIONS) && !has_extension(real, SCRIPTABLE) {
        return OpenRule::Open;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 != 0 && !has_extension(real, SCRIPTABLE) {
            return OpenRule::Refuse;
        }
    }
    OpenRule::Ask
}

#[cfg(test)]
mod tests;
