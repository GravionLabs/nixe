use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    // The C function of `DocumentScanner.swift` (#1399) is in the app target, so only the app
    // resolves it: an iOS artifact linked here (the cdylib) may leave it undefined.
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rustc-link-arg=-Wl,-U,_nixe_scan_document");
    }
    embed_profiles();
    embed_skill_names();
    // The ACL of the app-internal plugin of the system bars (#1533): the permission of its one
    // command, which the webview calls.
    let attributes = tauri_build::Attributes::new().plugin(
        "system-bars",
        tauri_build::InlinedPlugin::new().commands(&["setStyle"]),
    );
    tauri_build::try_build(attributes).expect("failed to run tauri-build")
}

/// The built-in vault profiles (ADR 0019, #1086): every file below `profiles/` is embedded with
/// `include_str!`, keyed by its path relative to `profiles/` with forward slashes. A new profile or
/// asset is a file there and needs no code.
fn embed_profiles() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("profiles");
    println!("cargo:rerun-if-changed={}", base.display());
    let mut files = Vec::new();
    collect(&base, &mut files);
    files.sort();
    let mut out = String::from("pub(crate) static PROFILE_FILES: &[(&str, &str)] = &[\n");
    for path in files {
        let key = path
            .strip_prefix(&base)
            .unwrap()
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/");
        out.push_str(&format!(
            "    ({key:?}, include_str!({:?})),\n",
            path.display().to_string()
        ));
    }
    out.push_str("];\n");
    let target = PathBuf::from(env::var("OUT_DIR").unwrap()).join("profiles.rs");
    fs::write(target, out).unwrap();
}

/// The names of the skills of this repository (`skills/<group>/<name>/SKILL.md`): the only ones a
/// vault profile from a Git repository may offer (ADR 0020, #1246).
fn embed_skill_names() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let mut names = Vec::new();
    println!("cargo:rerun-if-changed={}", base.display());
    for group in fs::read_dir(&base).unwrap() {
        let group = group.unwrap().path();
        if !group.is_dir() {
            continue;
        }
        println!("cargo:rerun-if-changed={}", group.display());
        for skill in fs::read_dir(&group).unwrap() {
            let skill = skill.unwrap().path();
            if skill.join("SKILL.md").is_file() {
                names.push(skill.file_name().unwrap().to_string_lossy().into_owned());
            }
        }
    }
    names.sort();
    let out = format!("pub(crate) static SKILLS: &[&str] = &{names:?};\n");
    let target = PathBuf::from(env::var("OUT_DIR").unwrap()).join("skills.rs");
    fs::write(target, out).unwrap();
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        println!("cargo:rerun-if-changed={}", path.display());
        if path.is_dir() {
            collect(&path, out);
        } else {
            out.push(path);
        }
    }
}
