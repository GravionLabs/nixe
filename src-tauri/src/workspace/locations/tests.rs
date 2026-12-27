use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::workspace::test_support::{device, temp_dir, NONE};
use crate::workspace::Workspace;

#[test]
fn the_resolver_turns_a_leading_variable_into_the_folder_of_the_device() {
    let loc = device(Path::new("/dev"));
    assert_eq!(loc.resolve("$Home/x/y").unwrap(), "/dev/home/x/y");
    assert_eq!(
        loc.resolve("$Documents/Books").unwrap(),
        "/dev/home/Documents/Books"
    );
    assert_eq!(loc.resolve("$Home").unwrap(), "/dev/home");
    assert_eq!(loc.resolve("$Home\\x").unwrap(), "/dev/home/x");
    assert_eq!(loc.resolve("/abs/path").unwrap(), "/abs/path");
}

fn listing(entries: &'static [&'static str]) -> impl Fn(&Path) -> Vec<PathBuf> {
    move |dir| {
        assert_eq!(dir, Path::new("/u/Library/CloudStorage"));
        entries.iter().map(|e| dir.join(e)).collect()
    }
}

fn cloud(platform: Platform, env: Option<&str>, entries: &'static [&'static str]) -> Locations {
    Locations::with_cloud(
        platform,
        Some(PathBuf::from("/u")),
        env.map(PathBuf::from),
        &listing(entries),
    )
}

#[test]
fn onedrive_on_windows_is_the_environment_variable() {
    let loc = cloud(Platform::Windows, Some("C:/Users/u/OneDrive"), &[]);
    assert_eq!(
        loc.resolve("$OneDrive/Books").unwrap(),
        "C:/Users/u/OneDrive/Books"
    );
    assert_eq!(loc.icloud, None);
    let none = cloud(Platform::Windows, None, &[]);
    assert_eq!(
        none.resolve("$OneDrive"),
        Err(Unresolved::NoValue("OneDrive".into()))
    );
}

#[test]
fn onedrive_on_macos_is_the_one_cloud_storage_folder() {
    let loc = cloud(
        Platform::MacOs,
        None,
        &["OneDrive-Personal", "Dropbox", "GoogleDrive-a"],
    );
    assert_eq!(
        loc.resolve("$OneDrive/x").unwrap(),
        "/u/Library/CloudStorage/OneDrive-Personal/x"
    );
    assert_eq!(
        cloud(Platform::MacOs, None, &["Dropbox"]).resolve("$OneDrive"),
        Err(Unresolved::NoValue("OneDrive".into()))
    );
}

#[test]
fn several_onedrive_folders_need_a_choice_that_names_them() {
    let mut loc = cloud(
        Platform::MacOs,
        None,
        &["OneDrive-Work", "OneDrive-Personal"],
    );
    let err = loc.resolve("$OneDrive/x").unwrap_err();
    assert_eq!(
        err,
        Unresolved::NeedsChoice {
            name: "OneDrive".into(),
            candidates: vec![
                "/u/Library/CloudStorage/OneDrive-Personal".into(),
                "/u/Library/CloudStorage/OneDrive-Work".into(),
            ],
        }
    );
    assert!(err.to_string().contains("OneDrive-Work"));
    loc.choose_onedrive(Path::new("/elsewhere"));
    assert!(loc.resolve("$OneDrive").is_err());
    loc.choose_onedrive(Path::new("/u/Library/CloudStorage/OneDrive-Work"));
    assert_eq!(
        loc.resolve("$OneDrive/x").unwrap(),
        "/u/Library/CloudStorage/OneDrive-Work/x"
    );
}

#[test]
fn icloud_is_the_cloud_docs_folder_on_macos_only() {
    let mac = cloud(Platform::MacOs, None, &[]);
    assert_eq!(
        mac.resolve("$iCloud/n").unwrap(),
        "/u/Library/Mobile Documents/com~apple~CloudDocs/n"
    );
    for p in [Platform::Windows, Platform::Other] {
        assert_eq!(
            cloud(p, None, &[]).resolve("$iCloud"),
            Err(Unresolved::NoValue("iCloud".into()))
        );
    }
}

#[test]
fn linux_has_neither_cloud_variable() {
    let loc = cloud(Platform::Other, Some("/ignored"), &["OneDrive-X"]);
    assert!(loc.resolve("$OneDrive").is_err());
    assert!(loc.resolve("$iCloud").is_err());
    assert_eq!(loc.resolve("$Home/x").unwrap(), "/u/x");
}

#[test]
fn a_choice_is_named_when_a_root_is_added() {
    let loc = cloud(Platform::MacOs, None, &["OneDrive-A", "OneDrive-B"]);
    let err = Workspace::new("c")
        .unwrap()
        .add_root(Path::new("$OneDrive/x"), &loc)
        .unwrap_err();
    assert!(
        err.contains("needs a choice") && err.contains("OneDrive-A"),
        "{err}"
    );
}

#[test]
fn an_own_variable_resolves_and_a_built_in_name_is_reserved() {
    let dir = temp_dir("own");
    let books = dir.join("Books");
    fs::create_dir_all(&books).unwrap();
    let mut own = OwnLocations::default();
    own.set("Books", books.to_str().unwrap(), None).unwrap();
    for reserved in ["Home", "home", "OneDrive", "iCloud", "Documents"] {
        let err = own
            .set(reserved, books.to_str().unwrap(), None)
            .unwrap_err();
        assert!(err.contains("built-in"), "{err}");
    }
    own.save(&dir).unwrap();
    let loc = device(&dir).with_own(&dir);
    assert_eq!(
        loc.resolve("$Books/x").unwrap(),
        format!("{}/x", slashes(&books))
    );
    assert_eq!(
        device(&dir).resolve("$Books").unwrap_err(),
        Unresolved::NoValue("Books".into())
    );
}

#[test]
fn an_own_variable_needs_an_existing_absolute_folder_and_a_plain_name() {
    let dir = temp_dir("own-bad");
    let mut own = OwnLocations::default();
    let ok = dir.to_str().unwrap();
    assert!(own
        .set("Books", "relative/dir", None)
        .unwrap_err()
        .contains("absolute"));
    let missing = dir.join("missing");
    assert!(own
        .set("Books", missing.to_str().unwrap(), None)
        .unwrap_err()
        .contains("existing folder"));
    assert!(own.set("my books", ok, None).is_err());
    assert!(own.set("", ok, None).is_err());
    assert!(own.set("a/b", ok, None).is_err());
    assert!(own.variables.is_empty());
}

#[test]
fn an_own_variable_is_added_edited_renamed_and_removed() {
    let dir = temp_dir("own-edit");
    let a = dir.join("a");
    let b = dir.join("b");
    fs::create_dir_all(&a).unwrap();
    fs::create_dir_all(&b).unwrap();
    let (a, b) = (a.to_str().unwrap(), b.to_str().unwrap());
    let mut own = OwnLocations::default();
    own.set("Books", a, None).unwrap();
    assert!(own.set("Books", b, None).unwrap_err().contains("exists"));
    own.set("Books", b, Some("Books")).unwrap();
    assert_eq!(own.variables["Books"], b);
    own.set("Library", b, Some("Books")).unwrap();
    assert_eq!(own.variables.keys().collect::<Vec<_>>(), ["Library"]);
    own.save(&dir).unwrap();
    assert_eq!(OwnLocations::load(&dir), own);
    assert!(own.remove("Library"));
    assert!(!own.remove("Library"));
    own.save(&dir).unwrap();
    assert!(OwnLocations::load(&dir).variables.is_empty());
}

#[test]
fn the_stored_onedrive_choice_settles_the_candidates_and_a_damaged_file_is_ignored() {
    let dir = temp_dir("own-choice");
    let work = "/u/Library/CloudStorage/OneDrive-Work";
    let own = OwnLocations {
        onedrive: Some(work.into()),
        ..OwnLocations::default()
    };
    own.save(&dir).unwrap();
    let loc = cloud(
        Platform::MacOs,
        None,
        &[
            "/u/Library/CloudStorage/OneDrive-Work",
            "/u/Library/CloudStorage/OneDrive-Home",
        ],
    )
    .with_own(&dir);
    assert_eq!(loc.resolve("$OneDrive/x").unwrap(), format!("{work}/x"));
    fs::write(dir.join(LOCATIONS_FILE), "{ damaged").unwrap();
    assert_eq!(OwnLocations::load(&dir), OwnLocations::default());
}

#[test]
fn a_folder_below_a_variable_offers_its_template_deepest_first() {
    let base = temp_dir("choices");
    let books = base.join("home/Documents/Books/fiction");
    fs::create_dir_all(&books).unwrap();
    let mut loc = device(&base);
    loc.own
        .insert("Books".into(), base.join("home/Documents/Books"));
    let got = loc.choices_for(&books);
    let templates: Vec<_> = got.iter().map(|c| c.template.as_str()).collect();
    assert_eq!(
        templates,
        [
            "$Books/fiction",
            "$Documents/Books/fiction",
            "$Home/Documents/Books/fiction"
        ]
    );
    assert!(got.iter().all(|c| c.resolved == slashes(&books)));
    // The variable's own folder is offered as the bare variable.
    let own = base.join("home/Documents/Books");
    assert_eq!(loc.choices_for(&own)[0].template, "$Books");
    // A resolved choice round-trips through add_root and keeps the template.
    let mut ws = Workspace::new("w").unwrap();
    let root = ws.add_root(Path::new(&got[0].template), &loc).unwrap();
    assert_eq!(root.template.as_deref(), Some("$Books/fiction"));
    assert_eq!(root.path, slashes(&books));
}

#[test]
fn a_folder_elsewhere_or_a_variable_without_value_offers_nothing() {
    let base = temp_dir("choices-none");
    let elsewhere = base.join("other/notes");
    fs::create_dir_all(&elsewhere).unwrap();
    assert!(device(&base).choices_for(&elsewhere).is_empty());
    assert!(NONE.choices_for(&base.join("home")).is_empty());
    // A sibling that only shares a name prefix is not below the variable.
    let sibling = base.join("home/Documents2");
    fs::create_dir_all(&sibling).unwrap();
    let got = device(&base).choices_for(&sibling);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].name, "Home");
}

#[test]
fn a_double_dollar_and_a_dollar_inside_a_path_are_literal() {
    let loc = device(Path::new("/dev"));
    assert_eq!(loc.resolve("$$name").unwrap(), "$name");
    assert_eq!(loc.resolve("$$Home/x").unwrap(), "$Home/x");
    assert_eq!(loc.resolve("/a/$Home/b").unwrap(), "/a/$Home/b");
    assert_eq!(loc.resolve("$/x").unwrap(), "$/x");
}

#[test]
fn an_unknown_variable_or_a_missing_folder_is_named() {
    assert_eq!(
        device(Path::new("/dev")).resolve("$Nope/x"),
        Err(Unresolved::NoValue("Nope".into()))
    );
    assert_eq!(
        NONE.resolve("$Home/x"),
        Err(Unresolved::NoValue("Home".into()))
    );
}
