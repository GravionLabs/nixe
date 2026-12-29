//! Reading a template note that a setting names. The file of a shared vault can be a link, so its
//! text is read only when the link stays in the vault.

use std::path::Path;

use super::canonical_root;

/// The text of the template `template`, a vault-relative path with or without `.md`. An error that
/// names it when it is missing or its file lies outside the vault, also through a link.
pub(crate) fn read_template(root: &Path, template: &str) -> Result<String, String> {
    let rel = template.replace('\\', "/");
    let rel = rel.trim_matches('/');
    let rel = if rel.to_lowercase().ends_with(".md") {
        rel.to_string()
    } else {
        format!("{rel}.md")
    };
    let outside = || format!("template {rel}: outside the vault");
    if rel.split('/').any(|c| c == "..") {
        return Err(outside());
    }
    let failed = |e: std::io::Error| format!("template {rel}: {e}");
    let file = dunce::canonicalize(root.join(&rel)).map_err(failed)?;
    if !file.starts_with(canonical_root(root)?) {
        return Err(outside());
    }
    std::fs::read_to_string(file).map_err(failed)
}
