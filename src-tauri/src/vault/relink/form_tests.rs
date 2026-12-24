//! The forms of a file link that `meta/file_links.rs` lists, rewritten by a rename or move.

use super::tests::{files, mv, run, shortest};
use super::*;

/// The four forms of #1850 with `name` as destination, among text that must stay.
fn four_forms(paren: &str, angle: &str) -> String {
    format!(
        "![alt (1)]({paren} \"Title (1)\") ![a](<{angle}> 't')\n\
         [r]: {paren} \"Title\"\n[s]: <{angle}>\n\
         <img alt=\"shot(1).png\" src=\"{paren}\" width=\"3\">"
    )
}

#[test]
fn renames_the_forms_with_parentheses() {
    let text = four_forms("shot(1).png", "shot(1).png");
    for (to, paren, angle) in [
        ("shot(2).png", "shot%282%29.png", "shot(2).png"),
        ("my shot.png", "my%20shot.png", "my shot.png"),
    ] {
        let got = shortest(&["a.md", "shot(1).png"], "shot(1).png", to, &text);
        assert_eq!(got, four_forms(paren, angle), "{to}");
    }
}

#[test]
fn a_move_updates_the_forms_with_parentheses() {
    let got = run(
        &["a.md", "shot(1).png"],
        "shot(1).png",
        "d/shot(1).png",
        LinkFormat::Absolute,
        &four_forms("shot(1).png", "shot(1).png"),
    );
    assert_eq!(got, four_forms("d/shot%281%29.png", "d/shot(1).png"));
}

#[test]
fn renames_html_links_across_lines_and_escapes_the_new_name() {
    let got = shortest(
        &["a.md", "a&b.png", "doc.zip"],
        "a&b.png",
        "\"c\"&'d'#1.png",
        "é <img\n  alt='x' src= ' a&amp;b.png '\n/> <a href=a&amp;b.png#top>y</a> <a href=\"doc.zip\">z</a>\r\n",
    );
    let new = "%22c%22&amp;%27d%27%231.png";
    assert_eq!(
        got,
        format!("é <img\n  alt='x' src= ' {new} '\n/> <a href={new}#top>y</a> <a href=\"doc.zip\">z</a>\r\n")
    );
}

#[test]
fn leaves_the_new_forms_in_code_and_comments_alone() {
    let text = "\u{feff}---\nx: <img src=a.png>\n---\n`<img src=a.png>` %% <img src=a.png> %% <!-- <img src=a.png> -->\n```\n[r]: a.png\n<img src=\"a.png\">\n![](a.png)\n```\n> ~~~\n> [r]: a.png\n> ~~~\n%%\n[r]: a.png\n%%\n";
    // The last line is no code, so it shows that the rename ran.
    let live = "<img src=a.png>";
    let got = shortest(
        &["a.md", "a.png"],
        "a.png",
        "b.png",
        &format!("{text}{live}"),
    );
    assert_eq!(got, format!("{text}<img src=b.png>"));
}

#[test]
fn leaves_what_the_index_does_not_list_alone() {
    let text = "![](a.png junk) <img data-src=\"a.png\"> <img alt=\"a.png\"> [^1]: a.png\n[r]: https://x.org/a.png\n![](//a.png)";
    let got = shortest(&["a.md", "a.png"], "a.png", "b.png", text);
    assert_eq!(got, text);
}

#[test]
fn a_moved_note_keeps_a_link_that_still_reads_right_as_written() {
    // Renamed within its folder, so every relative path still reads the same.
    let got = plan(
        &files(&["d/a.md", "d/shot (1).png"]),
        &mv("d/a.md", "d/b.md"),
        LinkFormat::Relative,
        &[],
        |_| Some("<img src=\"shot (1).png\">\n[r]: shot (1).png\n[m](shot%20(1).png)".to_string()),
    );
    assert!(got.is_empty(), "{got:?}");
}

#[test]
fn every_form_the_index_lists_is_rewritten() {
    use crate::vault::meta::{extract, file_links::FORMS};
    let targets: Vec<String> = extract(FORMS)
        .file_links
        .into_iter()
        .map(|l| l.target)
        .collect();
    let mut vault = vec!["a.md".to_string()];
    vault.extend(targets.iter().cloned());
    let moves: Vec<Move> = targets
        .iter()
        .map(|t| Move {
            from: t.clone(),
            to: format!("new {t}"),
        })
        .collect();
    let got = plan(
        &vault,
        &moves,
        LinkFormat::Absolute,
        &["a.md".to_string()],
        |p| (p == "a.md").then(|| FORMS.to_string()),
    );
    let after: Vec<String> = extract(&got[0].content)
        .file_links
        .into_iter()
        .map(|l| l.target)
        .collect();
    let expected: Vec<String> = targets.iter().map(|t| format!("new {t}")).collect();
    assert_eq!(after, expected);
    assert_eq!(got[0].links, targets.len());
}

#[test]
fn a_hash_in_a_name_is_encoded_in_a_markdown_link() {
    let got = run(
        &["a.md", "C# Notes.md"],
        "C# Notes.md",
        "d/C# Notes.md",
        LinkFormat::Absolute,
        "[x](C%23%20Notes.md#Head) [y](<C%23 Notes.md>)",
    );
    assert_eq!(got, "[x](d/C%23%20Notes.md#Head) [y](<d/C%23 Notes.md>)");
}
