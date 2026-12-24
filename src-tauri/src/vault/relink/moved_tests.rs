//! The wikilinks of a moved note keep their targets (#1831).

use super::tests::{files, mv};
use super::*;

/// Moves `from` to `to` and returns the text of the moved note, rewritten or not.
fn moved_note(vault: &[&str], from: &str, to: &str, format: LinkFormat, text: &str) -> String {
    let got = plan(&files(vault), &mv(from, to), format, &[], |p| {
        (p == from).then(|| text.to_string())
    });
    got.into_iter()
        .next()
        .map_or_else(|| text.to_string(), |r| r.content)
}

/// The files the wikilinks `targets` of the note `source` name in `vault`.
fn targets_of(vault: &[&str], source: &str, targets: &[&str]) -> Vec<Option<String>> {
    let resolver = Resolver::new(&files(vault));
    targets
        .iter()
        .map(|t| resolver.resolve_from(source, t))
        .collect()
}

#[test]
fn a_moved_note_keeps_the_targets_of_its_relative_wikilinks() {
    let got = moved_note(
        &["a/n/Note.md", "a/n/Sib.md", "a/Root.md"],
        "a/n/Note.md",
        "b/Note.md",
        LinkFormat::Shortest,
        "[[./Sib]] [[../Root]] ![[./Sib#H]] [[./Sib#^b|x]] [[./Sib\\|y]]",
    );
    assert_eq!(got, "[[Sib]] [[Root]] ![[Sib#H]] [[Sib#^b|x]] [[Sib\\|y]]");
    let after = ["b/Note.md", "a/n/Sib.md", "a/Root.md"];
    assert_eq!(
        targets_of(&after, "b/Note.md", &["Sib", "Root"]),
        [Some("a/n/Sib.md".into()), Some("a/Root.md".into())]
    );
    for (format, expect) in [
        (LinkFormat::Relative, "[[../a/n/Sib]]"),
        (LinkFormat::Absolute, "[[a/n/Sib]]"),
    ] {
        let got = moved_note(
            &["a/n/Note.md", "a/n/Sib.md"],
            "a/n/Note.md",
            "b/Note.md",
            format,
            "[[./Sib]]",
        );
        assert_eq!(got, expect);
    }
}

#[test]
fn a_moved_note_keeps_the_target_of_an_ambiguous_name() {
    let got = moved_note(
        &["a/Note.md", "a/README.md", "b/README.md"],
        "a/Note.md",
        "b/Note.md",
        LinkFormat::Shortest,
        "[[README]] [[README#H|r]]",
    );
    assert_eq!(got, "[[a/README]] [[a/README#H|r]]");
}

#[test]
fn a_wikilink_that_still_finds_its_file_is_not_rewritten() {
    let vault = ["a/Note.md", "a/Sib.md", "Root.md", "a/img.png"];
    let text = "[[Sib]] [[a/Sib]] [[../Root]] ![[img.png]] [[Missing]] [[./Gone]]";
    for format in [
        LinkFormat::Shortest,
        LinkFormat::Relative,
        LinkFormat::Absolute,
    ] {
        assert_eq!(
            moved_note(&vault, "a/Note.md", "b/Note.md", format, text),
            text
        );
    }
    // Both move together: the relative link between them still holds.
    let vault = files(&["d/Note.md", "d/Sib.md"]);
    let got = plan(
        &vault,
        &moves_of(&vault, "d", "e"),
        LinkFormat::Absolute,
        &[],
        |p| (p == "d/Note.md").then(|| "[[./Sib]] [[Sib]]".to_string()),
    );
    assert!(got.is_empty());
}
