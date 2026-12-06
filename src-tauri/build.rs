use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    embed_profiles();
    tauri_build::build()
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
