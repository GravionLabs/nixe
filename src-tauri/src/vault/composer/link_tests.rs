//! The wikilinks of extracted and merged text keep their targets (#1831).

use super::tests::{content, extract_plan, merge_plan, sel};
use super::*;

#[test]
fn extracted_text_keeps_the_targets_of_its_wikilinks() {
    let source = "[[./Sib]] [[../Root]] ![[./Sib#H]] [[README|r]] [[./Source#Top]]\n";
    let vault = [
        ("a/d/Source.md", source),
        ("a/d/Sib.md", ""),
        ("a/d/README.md", ""),
        ("b/README.md", ""),
        ("a/Root.md", ""),
    ];
    let plan = extract_plan(
        &vault,
        "a/d/Source.md",
        &sel(source, source.trim_end()),
        "b/New.md",
        false,
    )
    .unwrap();
    assert_eq!(
        content(&plan, "b/New.md"),
        "[[Sib]] [[Root]] ![[Sib#H]] [[d/README|r]] [[Source#Top]]\n"
    );
}

#[test]
fn extracted_text_keeps_a_name_the_new_note_takes() {
    let source = "see [[Sib]]\n";
    let plan = extract_plan(
        &[("d/Source.md", source), ("d/Sib.md", "")],
        "d/Source.md",
        &sel(source, "see [[Sib]]"),
        "e/Sib.md",
        false,
    )
    .unwrap();
    assert_eq!(content(&plan, "e/Sib.md"), "see [[d/Sib]]\n");
}

#[test]
fn extracting_redirects_relative_and_ambiguous_links_to_the_heading() {
    let source = "# Top\n## Part\nback [[./a#Part]] [[./a#Top]]\n";
    let plan = extract_plan(
        &[
            ("d/a.md", source),
            ("x/a.md", ""),
            ("c/Ref.md", "[[../d/a#Part]] [[../d/a#Top]]\n"),
            ("d/Near.md", "[[a#Part|p]]\n"),
        ],
        "d/a.md",
        &What::Heading { line: 2 },
        "d/Part.md",
        false,
    )
    .unwrap();
    assert_eq!(content(&plan, "c/Ref.md"), "[[Part#Part]] [[../d/a#Top]]\n");
    assert_eq!(content(&plan, "d/Near.md"), "[[Part#Part|p]]\n");
    assert_eq!(
        content(&plan, "d/Part.md"),
        "## Part\nback [[Part#Part]] [[./a#Top]]\n"
    );
}

#[test]
fn merge_keeps_the_targets_of_the_wikilinks_of_the_merged_note() {
    let plan = merge_plan(
        &[
            ("a/From.md", "[[./Sib]] [[README]] ![[./Sib#H|s]]\n"),
            ("a/Sib.md", ""),
            ("a/README.md", ""),
            ("b/README.md", ""),
            ("b/Into.md", "into\n"),
            ("c/Ref.md", "[[../a/From#H]]\n"),
        ],
        "a/From.md",
        "b/Into.md",
        LinkFormat::Shortest,
    )
    .unwrap();
    assert_eq!(
        content(&plan, "b/Into.md"),
        "into\n\n[[Sib]] [[a/README]] ![[Sib#H|s]]\n"
    );
    assert_eq!(content(&plan, "c/Ref.md"), "[[Into#H]]\n");
}
