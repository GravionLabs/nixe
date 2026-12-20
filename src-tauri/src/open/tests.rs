use std::fs;

use super::*;
use crate::access::Access;
use crate::command_error::ErrorCode;
use crate::test_dir::TestDir;

fn rule_of(name: &str) -> OpenRule {
    let dir = TestDir::new("nixe-open-");
    let file = dir.join(name);
    fs::write(&file, "x").unwrap();
    open_rule(&file)
}

#[test]
fn a_document_opens_without_asking() {
    for name in ["a.pdf", "b.DOCX", "c.png", "d.md", "e.csv", "f.mp4"] {
        assert_eq!(rule_of(name), OpenRule::Open, "{name}");
    }
}

#[test]
fn a_file_that_can_carry_script_or_is_unknown_asks() {
    for name in [
        "a.svg",
        "b.html",
        "c.htm",
        "d.xhtml",
        "e.zip",
        "f.docm",
        "g.xlsm",
        "h.unknown",
        "README",
    ] {
        assert_eq!(rule_of(name), OpenRule::Ask, "{name}");
    }
}

#[test]
fn a_program_or_script_is_never_opened() {
    for name in [
        "setup.command",
        "run.BAT",
        "a.lnk",
        "b.desktop",
        "c.exe",
        "d.ps1",
        "e.jar",
        "f.webloc",
        "g.url",
        "h.msi",
        "i.sh",
        "j.terminal",
        "k.py",
        "l.apk",
    ] {
        assert_eq!(rule_of(name), OpenRule::Refuse, "{name}");
    }
}

#[test]
fn a_folder_is_never_opened() {
    let dir = TestDir::new("nixe-open-");
    let bundle = dir.join("Setup.app");
    fs::create_dir(&bundle).unwrap();
    assert_eq!(open_rule(&bundle), OpenRule::Refuse);
}

#[cfg(unix)]
#[test]
fn an_executable_of_an_unknown_type_is_never_opened() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TestDir::new("nixe-open-");
    for (name, rule) in [
        ("tool", OpenRule::Refuse),
        ("data.bin2", OpenRule::Refuse),
        // A share or a FAT disk marks every file executable.
        ("paper.pdf", OpenRule::Open),
    ] {
        let file = dir.join(name);
        fs::write(&file, "x").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(open_rule(&file), rule, "{name}");
    }
}

#[test]
fn the_webview_cannot_open_a_path_with_the_opener() {
    let capability: serde_json::Value =
        serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
    let permissions = capability["permissions"].as_array().unwrap();
    let names: Vec<&str> = permissions
        .iter()
        .filter_map(|p| p.as_str().or_else(|| p["identifier"].as_str()))
        .filter(|name| name.starts_with("opener:"))
        .collect();
    assert_eq!(
        names,
        ["opener:allow-open-url", "opener:allow-default-urls"]
    );
}

#[test]
fn legacy_office_formats_ask() {
    for name in ["a.doc", "b.XLS", "c.ppt", "d.rtf"] {
        assert_eq!(rule_of(name), OpenRule::Ask, "{name}");
    }
}

#[test]
fn a_program_next_to_a_loose_note_is_named_as_one_not_as_out_of_reach() {
    let dir = TestDir::new("nixe-open-");
    let note = dir.join("note.md");
    fs::write(&note, "x").unwrap();
    let access = Access::default();
    access.grant(&note);
    for name in ["run.sh", "setup.exe", "Setup.app"] {
        let error = check_openable(&access, &dir.join(name)).unwrap_err();
        assert_eq!(error.code, ErrorCode::NotOpenable, "{name}");
    }
    let error = check_openable(&access, &dir.join("key.pem")).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotChosen);
}
