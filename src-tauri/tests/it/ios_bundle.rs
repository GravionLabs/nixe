//! The upload rules of App Store Connect that can be checked without a Mac (#1248): the icons,
//! the privacy manifests, the encryption answer, the device family, the usage texts, the document
//! types and the versions of the app and the extension.

use serde_yaml_ng::Value as Yaml;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

/// The targets of the Xcode project, each with the folder of its files.
const TARGETS: [(&str, &str); 2] = [
    ("nixe_iOS", "nixe_iOS"),
    ("ShareExtension", "ShareExtension"),
];
const MANIFEST: &str = "PrivacyInfo.xcprivacy";

fn apple(path: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("gen/apple")
        .join(path)
}

fn read(path: &str) -> String {
    fs::read_to_string(apple(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

#[derive(Debug, PartialEq)]
enum Plist {
    Dict(BTreeMap<String, Plist>),
    Array(Vec<Plist>),
    String(String),
    Integer(i64),
    Bool(bool),
}

impl Plist {
    fn get(&self, key: &str) -> &Plist {
        match self {
            Plist::Dict(map) => map.get(key).unwrap_or_else(|| panic!("no key {key}")),
            other => panic!("not a dict: {other:?}"),
        }
    }
}

/// The next tag of an XML property list and the text before it.
fn tag<'a>(rest: &mut &'a str) -> (&'a str, &'a str) {
    let open = rest.find('<').expect("a tag");
    let close = open + rest[open..].find('>').expect("the end of a tag");
    let found = (&rest[..open], &rest[open + 1..close]);
    *rest = &rest[close + 1..];
    found
}

/// The text of an element up to its closing tag.
fn text(rest: &mut &str, name: &str) -> String {
    let (text, end) = tag(rest);
    assert_eq!(end, format!("/{name}"), "unclosed <{name}>");
    assert!(!text.contains('&'), "entities are not read: {text}");
    text.to_string()
}

fn value(rest: &mut &str, name: &str) -> Plist {
    match name {
        "true/" => Plist::Bool(true),
        "false/" => Plist::Bool(false),
        "array/" => Plist::Array(Vec::new()),
        "dict/" => Plist::Dict(BTreeMap::new()),
        "string" => Plist::String(text(rest, name)),
        "integer" => Plist::Integer(text(rest, name).parse().expect("an integer")),
        "array" => {
            let mut items = Vec::new();
            loop {
                let (between, next) = tag(rest);
                assert!(between.trim().is_empty(), "text in an array: {between}");
                if next == "/array" {
                    return Plist::Array(items);
                }
                items.push(value(rest, next));
            }
        }
        "dict" => {
            let mut map = BTreeMap::new();
            loop {
                let (between, next) = tag(rest);
                assert!(between.trim().is_empty(), "text in a dict: {between}");
                if next == "/dict" {
                    return Plist::Dict(map);
                }
                assert_eq!(next, "key");
                let key = text(rest, "key");
                let (_, first) = tag(rest);
                let item = value(rest, first);
                assert!(map.insert(key.clone(), item).is_none(), "{key} twice");
            }
        }
        other => panic!("unknown element <{other}>"),
    }
}

/// Reads an XML property list; panics on anything it is not.
fn plist(path: &str) -> Plist {
    let source = read(path);
    let mut rest = source.as_str();
    assert!(tag(&mut rest).1.starts_with("?xml"), "{path}");
    assert!(tag(&mut rest).1.starts_with("!DOCTYPE plist"), "{path}");
    assert_eq!(tag(&mut rest).1, r#"plist version="1.0""#, "{path}");
    let (_, first) = tag(&mut rest);
    let root = value(&mut rest, first);
    assert_eq!(tag(&mut rest).1, "/plist", "{path}");
    assert!(rest.trim().is_empty(), "{path}: text after </plist>");
    root
}

fn project_yml() -> Yaml {
    serde_yaml_ng::from_str(&read("project.yml")).expect("project.yml")
}

/// The object of `project.pbxproj` with this id, from its definition to its end.
fn object<'a>(project: &'a str, id: &str) -> &'a str {
    let start = project
        .match_indices(&format!("\t\t{id} "))
        .map(|(at, _)| at)
        .find(|at| project[*at..].lines().next().unwrap().contains(" = {"))
        .unwrap_or_else(|| panic!("no object {id}"));
    let rest = &project[start..];
    let first = rest.lines().next().unwrap();
    if first.ends_with("};") {
        return first;
    }
    &rest[..rest.find("\n\t\t};").expect("the end of the object")]
}

/// The ids of a list such as `files = ( … );`.
fn ids<'a>(object: &'a str, list: &str) -> Vec<&'a str> {
    let marker = format!("{list} = (");
    let Some(start) = object.find(&marker) else {
        return Vec::new();
    };
    let body = &object[start + marker.len()..];
    body[..body.find(");").expect("the end of the list")]
        .lines()
        .filter_map(|line| line.split_whitespace().next())
        .collect()
}

/// The id of the object whose first line carries this comment and whose text holds `needle`.
fn find_id<'a>(project: &'a str, comment: &str, needle: &str) -> &'a str {
    project
        .lines()
        .filter(|line| line.contains(&format!(" /* {comment} */ = {{")))
        .map(|line| line.split_whitespace().next().unwrap())
        .find(|id| object(project, id).contains(needle))
        .unwrap_or_else(|| panic!("no {needle} named {comment}"))
}

#[test]
fn no_app_icon_has_an_alpha_channel() {
    let dir = apple("Assets.xcassets/AppIcon.appiconset");
    let mut icons = 0;
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "png") {
            continue;
        }
        let name = path.display();
        let png = fs::read(&path).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n", "{name}");
        assert_eq!(&png[12..16], b"IHDR", "{name}");
        // Color type 0 is gray, 2 RGB, 3 palette; 4 and 6 carry an alpha channel.
        assert!(
            [0, 2, 3].contains(&png[25]),
            "{name}: color type {}",
            png[25]
        );
        let mut at = 8;
        while at + 8 <= png.len() {
            let length = u32::from_be_bytes(png[at..at + 4].try_into().unwrap()) as usize;
            assert_ne!(&png[at + 4..at + 8], b"tRNS", "{name}: transparency");
            at += length + 12;
        }
        icons += 1;
    }
    assert!(icons > 0);
}

#[test]
fn the_privacy_manifests_declare_no_tracking_and_the_used_apis() {
    for (_, folder) in TARGETS {
        let manifest = plist(&format!("{folder}/{MANIFEST}"));
        assert_eq!(manifest.get("NSPrivacyTracking"), &Plist::Bool(false));
        for empty in ["NSPrivacyTrackingDomains", "NSPrivacyCollectedDataTypes"] {
            assert_eq!(manifest.get(empty), &Plist::Array(Vec::new()), "{folder}");
        }
        let Plist::Array(apis) = manifest.get("NSPrivacyAccessedAPITypes") else {
            panic!("{folder}: no list of APIs");
        };
        let declared: Vec<_> = apis
            .iter()
            .map(|api| {
                (
                    api.get("NSPrivacyAccessedAPIType"),
                    api.get("NSPrivacyAccessedAPITypeReasons"),
                )
            })
            .collect();
        let api = |category: &str, reason: &str| {
            (
                Plist::String(format!("NSPrivacyAccessedAPICategory{category}")),
                Plist::Array(vec![Plist::String(reason.to_string())]),
            )
        };
        // The extension only writes and renames files: none of these APIs.
        let expected = if folder == "nixe_iOS" {
            vec![
                api("FileTimestamp", "C617.1"),
                api("SystemBootTime", "35F9.1"),
            ]
        } else {
            Vec::new()
        };
        assert_eq!(
            declared,
            expected.iter().map(|(a, b)| (a, b)).collect::<Vec<_>>(),
            "{folder}"
        );
    }
}

#[test]
fn project_yml_lists_the_privacy_manifest_of_each_target_as_a_resource() {
    let yml = project_yml();
    for (target, folder) in TARGETS {
        let sources = yml["targets"][target]["sources"].as_sequence().unwrap();
        let source = |path: &str| {
            sources
                .iter()
                .find(|s| s["path"].as_str() == Some(path))
                .unwrap_or_else(|| panic!("{target}: no source {path}"))
        };
        let manifest = source(&format!("{folder}/{MANIFEST}"));
        assert_eq!(manifest["buildPhase"].as_str(), Some("resources"));
        // The folder source leaves it out, so xcodegen does not add it twice.
        assert_eq!(source(folder)["excludes"][0].as_str(), Some(MANIFEST));
    }
}

#[test]
fn the_xcode_project_copies_the_privacy_manifest_of_each_target() {
    let project = read("nixe.xcodeproj/project.pbxproj");
    for (target, folder) in TARGETS {
        let native = object(
            &project,
            find_id(&project, target, "isa = PBXNativeTarget;"),
        );
        let group = object(&project, find_id(&project, folder, "isa = PBXGroup;"));
        let copied: Vec<&str> = ids(native, "buildPhases")
            .into_iter()
            .map(|id| object(&project, id))
            .filter(|phase| phase.contains("isa = PBXResourcesBuildPhase;"))
            .flat_map(|phase| ids(phase, "files"))
            .filter_map(|id| {
                let file = object(&project, id).split("fileRef = ").nth(1)?;
                file.split_whitespace().next()
            })
            .filter(|id| object(&project, id).contains(&format!("path = {MANIFEST};")))
            .collect();
        assert_eq!(copied.len(), 1, "{target}: {copied:?}");
        // The reference lies in the group of the target, so its path points at the right file.
        let children = ids(group, "children");
        assert!(children.contains(&copied[0]), "{target}: wrong group");
    }
}

#[test]
fn the_app_answers_the_encryption_question() {
    let info = plist("nixe_iOS/Info.plist");
    assert_eq!(
        info.get("ITSAppUsesNonExemptEncryption"),
        &Plist::Bool(false)
    );
    let yml = project_yml();
    let properties = &yml["targets"]["nixe_iOS"]["info"]["properties"];
    assert_eq!(
        properties["ITSAppUsesNonExemptEncryption"].as_bool(),
        Some(false)
    );
}

/// iOS ends an app that opens the camera (#1396) or adds to the photo library (#1397) without
/// saying why.
#[test]
fn the_app_says_why_it_uses_the_camera_and_the_photo_library() {
    let info = plist("nixe_iOS/Info.plist");
    let yml = project_yml();
    for key in [
        "NSCameraUsageDescription",
        "NSPhotoLibraryAddUsageDescription",
    ] {
        let Plist::String(text) = info.get(key) else {
            panic!("{key} is not a string");
        };
        assert!(!text.is_empty(), "{key}");
        let listed = yml["targets"]["nixe_iOS"]["info"]["properties"][key]
            .as_str()
            .unwrap_or_else(|| panic!("{key} in project.yml"));
        assert_eq!(listed, text, "{key}");
    }
}

/// The first App Store build is for the iPhone only; the iPad follows once it is checked (#1626).
#[test]
fn the_app_and_the_extension_target_the_iphone_only() {
    let yml = project_yml();
    for target in ["nixe_iOS", "ShareExtension"] {
        assert_eq!(
            yml["targets"][target]["settings"]["base"]["TARGETED_DEVICE_FAMILY"].as_str(),
            Some("1"),
            "{target} in project.yml"
        );
    }
    let project = read("nixe.xcodeproj/project.pbxproj");
    let families: Vec<&str> = project
        .lines()
        .filter_map(|line| line.trim().strip_prefix("TARGETED_DEVICE_FAMILY = "))
        .collect();
    assert_eq!(
        families, ["1;"; 4],
        "TARGETED_DEVICE_FAMILY in project.pbxproj"
    );
}

/// The release build reaches Git servers on the LAN, so the text names them, not the dev server (#1626).
#[test]
fn the_app_says_why_it_uses_the_local_network() {
    let info = plist("nixe_iOS/Info.plist");
    let Plist::String(text) = info.get("NSLocalNetworkUsageDescription") else {
        panic!("NSLocalNetworkUsageDescription is not a string");
    };
    assert!(text.contains("Git servers"), "{text}");
    assert!(!text.contains("development"), "{text}");
    let yml = project_yml();
    let listed = yml["targets"]["nixe_iOS"]["info"]["properties"]["NSLocalNetworkUsageDescription"]
        .as_str()
        .expect("NSLocalNetworkUsageDescription in project.yml");
    assert_eq!(listed, text);
}

/// "Open in Nixe" for Markdown files needs content types; extensions alone are not enough on iOS (#1626).
#[test]
fn markdown_files_offer_open_in_nixe() {
    let types = ["net.daringfireball.markdown", "public.plain-text"];
    let info = plist("nixe_iOS/Info.plist");
    let Plist::Array(documents) = info.get("CFBundleDocumentTypes") else {
        panic!("CFBundleDocumentTypes is not an array");
    };
    let markdown = documents
        .iter()
        .find(|document| document.get("CFBundleTypeName") == &Plist::String("Markdown".into()))
        .expect("a Markdown document type");
    let expected = Plist::Array(types.iter().map(|t| Plist::String((*t).into())).collect());
    assert_eq!(markdown.get("LSItemContentTypes"), &expected);

    let config: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"))
            .expect("tauri.conf.json"),
    )
    .expect("tauri.conf.json is JSON");
    assert_eq!(
        config["bundle"]["fileAssociations"][0]["contentTypes"],
        serde_json::json!(types)
    );
}

#[test]
fn the_app_and_the_extension_have_the_same_versions() {
    let yml = project_yml();
    let app = plist("nixe_iOS/Info.plist");
    for key in ["CFBundleShortVersionString", "CFBundleVersion"] {
        let expected = app.get(key);
        for (target, folder) in TARGETS {
            assert_eq!(plist(&format!("{folder}/Info.plist")).get(key), expected);
            let listed = yml["targets"][target]["info"]["properties"][key].as_str();
            assert_eq!(&Plist::String(listed.unwrap().to_string()), expected);
        }
    }
}
