//! Which names work for a saved workspace (a file name) and for a root (a link prefix).

/// A root name that works as the prefix of a link (`[[Name:Note]]`): not empty, at most 100
/// characters, no `:` (it ends the prefix) and none of the characters that end or split a link.
pub(super) fn valid_root_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    let bad = name.is_empty()
        || name.chars().count() > 100
        || name.chars().any(|c| c.is_control() || ":[]|#^".contains(c));
    if bad {
        Err(format!(
            "\"{name}\" is not a valid root name (not empty, none of : [ ] | # ^)"
        ))
    } else {
        Ok(name.to_string())
    }
}

/// A workspace name that is a safe file name: no separators, no leading dot, not empty.
pub(super) fn valid_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    let bad = name.is_empty()
        || name.starts_with('.')
        || name.len() > 100
        || name.ends_with('.')
        || is_reserved(name)
        || name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c));
    if bad {
        Err(format!("\"{name}\" is not a valid workspace name"))
    } else {
        Ok(name.to_string())
    }
}

/// Names that Windows keeps for devices (`CON`, `NUL`, `COM1` …), with or without an extension.
fn is_reserved(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or(name)
        .trim()
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit() && c != '0'))
}
