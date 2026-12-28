//! Native application menu. Custom items are forwarded to the frontend as a
//! `menu` event carrying the item id.

use std::collections::HashMap;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, MenuItemKind, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Runtime};

use crate::settings::Language;

pub const MENU_EVENT: &str = "menu";
/// Handled natively (macOS only), never forwarded to the frontend.
pub const INSTALL_CLI_ID: &str = "install-cli";
/// Handled natively, never forwarded: registers the Native Messaging host (#513).
pub const INSTALL_BROWSER_ID: &str = "install-browser-support";
/// Forwarded to the frontend, which runs the update check and shows the result.
pub const CHECK_UPDATES_ID: &str = "check-updates";

/// The custom labels of the menu and of the tray of the capture window (#332): the id, the English
/// and the German text. Predefined items (copy, select all, quit, …) keep the labels of the
/// operating system, and the app name "Nixe" stays as it is.
const LABELS: &[(&str, &str, &str)] = &[
    ("file", "File", "Datei"),
    ("edit", "Edit", "Bearbeiten"),
    ("view", "View", "Ansicht"),
    ("help", "Help", "Hilfe"),
    ("window", "Window", "Fenster"),
    ("new-note", "New Note", "Neue Notiz"),
    ("quick-switcher", "Quick Switcher…", "Schnellwechsler…"),
    ("command-palette", "Command Palette…", "Befehlspalette…"),
    ("open-file", "Open File…", "Datei öffnen…"),
    ("open-folder", "Open Folder…", "Ordner öffnen…"),
    ("open-recent", "Open Recent…", "Zuletzt geöffnet…"),
    ("new-vault", "New Vault…", "Neuer Vault…"),
    ("clone-vault", "Clone Vault…", "Vault klonen…"),
    ("reload", "Reload", "Neu laden"),
    ("new-tab", "New Tab", "Neuer Tab"),
    ("close-tab", "Close Tab", "Tab schließen"),
    (
        "reopen-closed-tab",
        "Reopen Closed Tab",
        "Geschlossenen Tab wieder öffnen",
    ),
    (
        "split-right",
        "Split Tab to the Right",
        "Tab nach rechts teilen",
    ),
    ("open-settings", "Settings…", "Einstellungen…"),
    ("back", "Back", "Zurück"),
    ("forward", "Forward", "Vor"),
    (
        "toggle-sidebar",
        "Toggle Sidebar",
        "Seitenleiste ein-/ausblenden",
    ),
    (
        "toggle-backlinks",
        "Toggle Backlinks Panel",
        "Backlinks-Panel ein-/ausblenden",
    ),
    (
        "toggle-outline",
        "Toggle Outline Panel",
        "Gliederungs-Panel ein-/ausblenden",
    ),
    (
        "toggle-editor",
        "Toggle Source Mode",
        "Quellmodus ein-/ausschalten",
    ),
    ("view-live", "Live Preview", "Live-Vorschau"),
    ("view-source", "Source", "Quelle"),
    ("view-reading", "Reading", "Lesemodus"),
    (
        "toggle-reading",
        "Toggle Reading View",
        "Lesemodus ein-/ausschalten",
    ),
    ("search", "Search Vault", "Vault durchsuchen"),
    (
        "toggle-math",
        "Toggle LaTeX Math",
        "LaTeX-Mathematik ein-/ausschalten",
    ),
    (
        "cycle-theme",
        "Cycle Theme (System/Light/Dark)",
        "Design wechseln (System/Hell/Dunkel)",
    ),
    ("zoom-in", "Zoom In", "Vergrößern"),
    ("zoom-out", "Zoom Out", "Verkleinern"),
    ("zoom-reset", "Actual Size", "Originalgröße"),
    (
        INSTALL_CLI_ID,
        "Install Command Line Tool…",
        "Kommandozeilenwerkzeug installieren…",
    ),
    (
        INSTALL_BROWSER_ID,
        "Install browser extension support…",
        "Browser-Erweiterung installieren…",
    ),
    (
        CHECK_UPDATES_ID,
        "Check for Updates…",
        "Nach Updates suchen…",
    ),
    ("show-log", "Show Log", "Protokoll anzeigen"),
    ("copy-log", "Copy Log", "Protokoll kopieren"),
    (
        "reveal-log-folder",
        "Reveal Log Folder",
        "Protokollordner anzeigen",
    ),
    ("tray-capture", "New capture", "Neue Erfassung"),
    ("tray-open", "Open Nixe", "Nixe öffnen"),
    ("tray-quit", "Quit", "Beenden"),
];

/// The label of a custom item or submenu in `lang`; an id without a label shows its id.
pub fn label(id: &str, lang: Language) -> String {
    LABELS.iter().find(|(key, _, _)| *key == id).map_or_else(
        || id.to_string(),
        |(_, en, de)| match lang {
            Language::En => (*en).to_string(),
            Language::De => (*de).to_string(),
        },
    )
}

/// A predefined item of the Edit menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EditItem {
    Cut,
    Copy,
    Paste,
    SelectAll,
}

/// The items of the Edit menu. On macOS the webview gets ⌘X, ⌘C, ⌘V and ⌘A only through them
/// (#2061). Elsewhere the webview handles cut and paste itself, and an accelerator of the menu
/// would take Ctrl+V from the terminal.
fn edit_items(macos: bool) -> &'static [EditItem] {
    use EditItem::{Copy, Cut, Paste, SelectAll};
    if macos {
        &[Cut, Copy, Paste, SelectAll]
    } else {
        &[Copy, SelectAll]
    }
}

pub fn build<R: Runtime>(app: &AppHandle<R>, lang: Language) -> tauri::Result<Menu<R>> {
    let item = |id: &str, accelerator: Option<&str>| {
        let builder = MenuItemBuilder::with_id(id, label(id, lang));
        match accelerator {
            Some(acc) => builder.accelerator(acc).build(app),
            None => builder.build(app),
        }
    };

    let mut file = SubmenuBuilder::new(app, label("file", lang))
        .item(&item("new-note", Some("CmdOrCtrl+N"))?)
        .item(&item("quick-switcher", Some("CmdOrCtrl+O"))?)
        .item(&item("command-palette", Some("CmdOrCtrl+P"))?)
        .item(&item("open-file", Some("CmdOrCtrl+Shift+P"))?)
        .item(&item("open-folder", Some("CmdOrCtrl+Shift+O"))?)
        .item(&item("open-recent", None)?)
        .item(&item("new-vault", None)?)
        .item(&item("clone-vault", None)?)
        .separator()
        .item(&item("reload", Some("CmdOrCtrl+R"))?)
        .separator()
        .item(&item("new-tab", Some("CmdOrCtrl+T"))?)
        // Closes the tab; the frontend closes the window when only an empty tab is left.
        .item(&item("close-tab", Some("CmdOrCtrl+W"))?)
        .item(&item("reopen-closed-tab", Some("CmdOrCtrl+Shift+T"))?)
        .item(&item("split-right", None)?);
    if !cfg!(target_os = "macos") {
        file = file
            .separator()
            .item(&item("open-settings", Some("CmdOrCtrl+,"))?)
            .quit();
    }

    let mut edit = SubmenuBuilder::new(app, label("edit", lang));
    for entry in edit_items(cfg!(target_os = "macos")) {
        edit = match entry {
            EditItem::Cut => edit.cut(),
            EditItem::Copy => edit.copy(),
            EditItem::Paste => edit.paste(),
            EditItem::SelectAll => edit.select_all(),
        };
    }
    let edit = edit.build()?;

    let view = SubmenuBuilder::new(app, label("view", lang))
        .item(&item("back", Some("CmdOrCtrl+["))?)
        .item(&item("forward", Some("CmdOrCtrl+]"))?)
        .separator()
        .item(&item("toggle-sidebar", Some("CmdOrCtrl+B"))?)
        .item(&item("toggle-backlinks", Some("CmdOrCtrl+Shift+B"))?)
        .item(&item("toggle-outline", Some("CmdOrCtrl+Shift+L"))?)
        .item(&item("toggle-editor", Some("CmdOrCtrl+E"))?)
        .separator()
        .item(&item("view-live", None)?)
        .item(&item("view-source", None)?)
        .item(&item("view-reading", None)?)
        .item(&item("toggle-reading", Some("CmdOrCtrl+Alt+E"))?)
        .separator()
        .item(&item("search", Some("CmdOrCtrl+Shift+F"))?)
        .item(&item("toggle-math", None)?)
        .item(&item("cycle-theme", None)?)
        .separator()
        .item(&item("zoom-in", Some("CmdOrCtrl+="))?)
        .item(&item("zoom-out", Some("CmdOrCtrl+-"))?)
        .item(&item("zoom-reset", Some("CmdOrCtrl+0"))?)
        .separator()
        .fullscreen()
        .build()?;

    let mut menu = MenuBuilder::new(app);
    if cfg!(target_os = "macos") {
        let app_menu = SubmenuBuilder::new(app, "Nixe")
            .about(None)
            .separator()
            .item(&item("open-settings", Some("CmdOrCtrl+,"))?)
            .separator()
            .item(&item(INSTALL_CLI_ID, None)?)
            .item(&item(INSTALL_BROWSER_ID, None)?)
            .item(&item(CHECK_UPDATES_ID, None)?)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        menu = menu.item(&app_menu);
    }
    menu = menu.item(&file.build()?).item(&edit).item(&view);
    let mut help = SubmenuBuilder::new(app, label("help", lang));
    if !cfg!(target_os = "macos") {
        help = help
            .item(&item(CHECK_UPDATES_ID, None)?)
            .item(&item(INSTALL_BROWSER_ID, None)?);
    }
    // The log is for a bug report: show it, copy its end, or open its folder.
    let help = help
        .item(&item("show-log", None)?)
        .item(&item("copy-log", None)?)
        .item(&item("reveal-log-folder", None)?)
        .build()?;
    menu = menu.item(&help);
    if cfg!(target_os = "macos") {
        let window = SubmenuBuilder::new(app, label("window", lang))
            .minimize()
            .maximize()
            .build()?;
        menu = menu.item(&window);
    }
    menu.build()
}

pub fn forward_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let _ = app.emit(MENU_EVENT, id);
}

/// Sets the accelerator of every menu item named in `shortcuts` (`None` removes it), looking into
/// the submenus. Ids that are no menu item are skipped, and so is an accelerator the menu cannot
/// parse: the item keeps what it had. Returns how many items changed.
pub fn apply_shortcuts<R: Runtime>(
    app: &AppHandle<R>,
    shortcuts: &HashMap<String, Option<String>>,
) -> usize {
    let Some(menu) = app.menu() else { return 0 };
    let Ok(items) = menu.items() else { return 0 };
    apply_to(items, shortcuts)
}

fn apply_to<R: Runtime>(
    items: Vec<MenuItemKind<R>>,
    shortcuts: &HashMap<String, Option<String>>,
) -> usize {
    let mut changed = 0;
    for kind in items {
        match &kind {
            MenuItemKind::Submenu(sub) => {
                if let Ok(inner) = sub.items() {
                    changed += apply_to(inner, shortcuts);
                }
            }
            MenuItemKind::MenuItem(mi) => {
                if let Some(acc) = shortcuts.get(mi.id().as_ref()) {
                    if mi.set_accelerator(acc.as_deref()).is_ok() {
                        changed += 1;
                    }
                }
            }
            _ => {}
        }
    }
    changed
}

/// The shortcuts the frontend sends, without the ones that cannot be an accelerator (empty or
/// absurdly long text); an empty one means "no shortcut".
pub fn clean_shortcuts(raw: HashMap<String, Option<String>>) -> HashMap<String, Option<String>> {
    raw.into_iter()
        .filter(|(id, _)| !id.is_empty() && id.len() <= 128)
        .map(|(id, acc)| {
            let acc = acc.filter(|a| !a.is_empty() && a.len() <= 64);
            (id, acc)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_shortcuts_drops_empty_and_oversized() {
        let mut raw = HashMap::new();
        raw.insert("a".to_string(), Some("CmdOrCtrl+K".to_string()));
        raw.insert("b".to_string(), Some(String::new()));
        raw.insert("c".to_string(), None);
        raw.insert("d".to_string(), Some("x".repeat(65)));
        raw.insert(String::new(), Some("CmdOrCtrl+J".to_string()));
        let clean = clean_shortcuts(raw);
        assert_eq!(clean.len(), 4);
        assert_eq!(clean["a"].as_deref(), Some("CmdOrCtrl+K"));
        assert_eq!(clean["b"], None);
        assert_eq!(clean["c"], None);
        assert_eq!(clean["d"], None);
    }

    #[test]
    fn every_id_has_a_label_in_both_languages() {
        let mut ids = std::collections::HashSet::new();
        for (id, en, de) in LABELS {
            assert!(ids.insert(*id), "duplicate menu id {id}");
            assert!(!en.trim().is_empty(), "no English label for {id}");
            assert!(!de.trim().is_empty(), "no German label for {id}");
            assert_eq!(label(id, Language::En), *en);
            assert_eq!(label(id, Language::De), *de);
        }
    }

    #[test]
    fn the_edit_menu_of_macos_cuts_and_pastes() {
        // #2061: without these items ⌘X and ⌘V never reach the webview.
        assert_eq!(
            edit_items(true),
            [
                EditItem::Cut,
                EditItem::Copy,
                EditItem::Paste,
                EditItem::SelectAll
            ]
        );
        assert_eq!(edit_items(false), [EditItem::Copy, EditItem::SelectAll]);
    }

    #[test]
    fn the_file_menu_offers_a_new_vault() {
        // #1341: "New vault…" was a command without an entry in File.
        assert_eq!(label("new-vault", Language::En), "New Vault…");
        assert_eq!(label("new-vault", Language::De), "Neuer Vault…");
    }

    #[test]
    fn labels_keep_their_english_text_and_translate_german() {
        assert_eq!(label("quick-switcher", Language::En), "Quick Switcher…");
        assert_eq!(label("file", Language::De), "Datei");
        assert_eq!(label("tray-quit", Language::De), "Beenden");
        // Accelerators and ids are not labels: an unknown id shows itself.
        assert_eq!(label("no-such-item", Language::De), "no-such-item");
    }
}
