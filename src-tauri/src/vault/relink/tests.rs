use super::*;
use crate::test_dir::TestDir;
use std::fs;

pub(super) fn files(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

pub(super) fn mv(from: &str, to: &str) -> Vec<Move> {
    vec![Move {
        from: from.into(),
        to: to.into(),
    }]
}

/// Rewrites `text` in `a.md` (which stays) after `from` moved to `to`.
fn run(vault: &[&str], from: &str, to: &str, format: LinkFormat, text: &str) -> String {
    let vault = files(vault);
    let source = "a.md".to_string();
    let texts = HashMap::from([(source.clone(), text.to_string())]);
    let got = plan(&vault, &mv(from, to), format, &[source], |p| {
        texts.get(p).cloned()
    });
    got.into_iter()
        .next()
        .map_or_else(|| text.to_string(), |r| r.content)
}

fn shortest(vault: &[&str], from: &str, to: &str, text: &str) -> String {
    run(vault, from, to, LinkFormat::Shortest, text)
}

#[test]
fn renames_wikilinks_and_keeps_alias_heading_and_block() {
    let v = ["a.md", "Old.md"];
    let got = shortest(
        &v,
        "Old.md",
        "New.md",
        "[[Old]] [[Old|shown]] [[Old#Head]] [[Old#^abc|x]] [[ Old#H | y ]] ![[Old]] [[Other]]",
    );
    assert_eq!(
        got,
        "[[New]] [[New|shown]] [[New#Head]] [[New#^abc|x]] [[ New#H | y ]] ![[New]] [[Other]]"
    );
}

#[test]
fn renames_a_table_link_and_keeps_the_escaped_pipe() {
    let got = shortest(
        &["a.md", "Old.md"],
        "Old.md",
        "New.md",
        "| [[Old\\|shown]] | ![[Old\\|100]] | [[Old#H\\|x]] |",
    );
    assert_eq!(got, "| [[New\\|shown]] | ![[New\\|100]] | [[New#H\\|x]] |");
}

#[test]
fn an_explicit_extension_stays() {
    let got = shortest(
        &["a.md", "Old.md"],
        "Old.md",
        "New.md",
        "[[Old.md]] [[Old]]",
    );
    assert_eq!(got, "[[New.md]] [[New]]");
}

#[test]
fn matches_case_insensitively_and_by_path() {
    let v = ["a.md", "d/Old.md"];
    let got = shortest(&v, "d/Old.md", "d/New.md", "[[old]] [[d/Old]] [[D/old|x]]");
    assert_eq!(got, "[[New]] [[New]] [[New|x]]");
}

#[test]
fn a_moved_note_keeps_its_relative_link_to_a_file_stored_in_nfd() {
    let vault = files(&["d/a.md", "d/U\u{308}.md", "x/U\u{308}.md"]);
    let got = plan(
        &vault,
        &mv("d/a.md", "e/a.md"),
        LinkFormat::Shortest,
        &[],
        |_| Some("[t](\u{dc}.md)".to_string()),
    );
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].content, "[t](d/U\u{308}.md)");
}

#[test]
fn rewrites_markdown_links_and_images() {
    let v = ["a.md", "Old note.md", "img.png"];
    let got = shortest(
        &v,
        "Old note.md",
        "My note.md",
        "[t](Old%20note.md#Head) [u](<Old note.md>) ![i](img.png) [web](https://x.y/Old%20note.md)",
    );
    assert_eq!(
        got,
        "[t](My%20note.md#Head) [u](<My note.md>) ![i](img.png) [web](https://x.y/Old%20note.md)"
    );
    let got = shortest(
        &["a.md", "img.png"],
        "img.png",
        "pics/img.png",
        "![i](img.png) ![[img.png]]",
    );
    assert_eq!(got, "![i](img.png) ![[img.png]]");
    let got = run(
        &["a.md", "img.png"],
        "img.png",
        "pics/img.png",
        LinkFormat::Absolute,
        "![i](img.png) ![[img.png]]",
    );
    assert_eq!(got, "![i](pics/img.png) ![[pics/img.png]]");
}

#[test]
fn shortest_adds_folders_only_when_the_name_is_taken() {
    let v = ["a.md", "Old.md", "x/Twin.md"];
    assert_eq!(shortest(&v, "Old.md", "y/Moved.md", "[[Old]]"), "[[Moved]]");
    assert_eq!(shortest(&v, "Old.md", "y/Twin.md", "[[Old]]"), "[[y/Twin]]");
    let deep = ["a.md", "Old.md", "p/q/Twin.md", "r/q/Twin.md"];
    assert_eq!(
        shortest(&deep, "Old.md", "s/q/Twin.md", "[[Old]]"),
        "[[s/q/Twin]]"
    );
}

#[test]
fn absolute_and_relative_forms() {
    let v = ["d/a.md", "Old.md"];
    let text = "[[Old#H|x]] [m](Old.md)";
    let abs = run(
        &["a.md", "Old.md"],
        "Old.md",
        "x/y/New.md",
        LinkFormat::Absolute,
        text,
    );
    assert_eq!(abs, "[[x/y/New#H|x]] [m](x/y/New.md)");
    // The source is d/a.md in this vault, so a.md below is not the note.
    let vault = files(&v);
    let texts = HashMap::from([("d/a.md".to_string(), text.to_string())]);
    let rel = plan(
        &vault,
        &mv("Old.md", "x/y/New.md"),
        LinkFormat::Relative,
        &["d/a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(rel[0].content, "[[../x/y/New#H|x]] [m](../x/y/New.md)");
    let sibling = plan(
        &vault,
        &mv("Old.md", "d/New.md"),
        LinkFormat::Relative,
        &["d/a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(sibling[0].content, "[[New#H|x]] [m](New.md)");
    // The relative links resolve from d/a.md, so the next rename rewrites them again.
    let texts = HashMap::from([("d/a.md".to_string(), rel[0].content.clone())]);
    let again = plan(
        &files(&["d/a.md", "x/y/New.md"]),
        &mv("x/y/New.md", "z/Last.md"),
        LinkFormat::Relative,
        &["d/a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(again[0].content, "[[../z/Last#H|x]] [m](../z/Last.md)");
}

/// Rewrites `text` in `folder/X.md` after `a/Note.md` moved to the root, next to `folder/Note.md`.
fn into_the_root_beside_a_sibling(format: LinkFormat, text: &str) -> String {
    let source = "folder/X.md".to_string();
    let texts = HashMap::from([(source.clone(), text.to_string())]);
    let got = plan(
        &files(&["folder/X.md", "folder/Note.md", "a/Note.md"]),
        &mv("a/Note.md", "Note.md"),
        format,
        &[source],
        |p| texts.get(p).cloned(),
    );
    got[0].content.clone()
}

#[test]
fn a_markdown_link_never_names_the_sibling_of_the_same_name() {
    let text = "[x](../a/Note.md) [[a/Note]]";
    // `Note.md` read from folder/X.md is the sibling folder/Note.md, so the root is anchored.
    assert_eq!(
        into_the_root_beside_a_sibling(LinkFormat::Shortest, text),
        "[x](/Note.md) [[Note]]"
    );
    assert_eq!(
        into_the_root_beside_a_sibling(LinkFormat::Absolute, text),
        "[x](/Note.md) [[Note]]"
    );
    assert_eq!(
        into_the_root_beside_a_sibling(LinkFormat::Relative, text),
        "[x](../Note.md) [[../Note]]"
    );
}

#[test]
fn a_relative_wikilink_to_a_sibling_is_dotted_when_the_root_has_the_name() {
    let texts = HashMap::from([("d/a.md".to_string(), "[[Old]] [m](../Old.md)".to_string())]);
    let got = plan(
        &files(&["d/a.md", "Old.md", "New.md"]),
        &mv("Old.md", "d/New.md"),
        LinkFormat::Relative,
        &["d/a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    // `[[New]]` would name the root New.md, which stays.
    assert_eq!(got[0].content, "[[./New]] [m](New.md)");
}

#[test]
fn an_ambiguous_wikilink_follows_the_nearest_note() {
    let got = plan(
        &files(&["d/a.md", "d/Twin.md", "e/Twin.md"]),
        &mv("d/Twin.md", "d/Moved.md"),
        LinkFormat::Shortest,
        &["d/a.md".to_string()],
        |p| (p == "d/a.md").then(|| "[[Twin]]".to_string()),
    );
    assert_eq!(got[0].content, "[[Moved]]");
}

#[test]
fn leaves_code_comments_and_frontmatter_alone() {
    let v = ["a.md", "Old.md"];
    let text = "---\nrelated: \"[[Old]]\"\n---\n`[[Old]]` and [[Old]]\n```\n[[Old]]\n```\n%% [[Old]] %%\n%%\n[[Old]]\n%%\n``a `[[Old]]` b``\n[[Old]]\n";
    let got = shortest(&v, "Old.md", "New.md", text);
    let expect = "---\nrelated: \"[[Old]]\"\n---\n`[[Old]]` and [[New]]\n```\n[[Old]]\n```\n%% [[Old]] %%\n%%\n[[Old]]\n%%\n``a `[[Old]]` b``\n[[New]]\n";
    assert_eq!(got, expect);
}

#[test]
fn non_ascii_text_around_links_is_kept() {
    let got = shortest(
        &["a.md", "Old.md"],
        "Old.md",
        "New.md",
        "café 日本 😀 [[Old]] `é` %% ü %% [[Old|ä]]",
    );
    assert_eq!(got, "café 日本 😀 [[New]] `é` %% ü %% [[New|ä]]");
}

#[test]
fn keeps_line_endings_and_bom() {
    let got = shortest(
        &["a.md", "Old.md"],
        "Old.md",
        "New.md",
        "\u{feff}x [[Old]]\r\ny\r\n[[Old]]",
    );
    assert_eq!(got, "\u{feff}x [[New]]\r\ny\r\n[[New]]");
}

#[test]
fn ambiguous_or_missing_targets_are_left_alone() {
    let v = ["a.md", "Old.md", "d/Twin.md", "e/Twin.md"];
    let text = "[[Missing]] [[Twin]] [[#Head]] [[Old]]";
    assert_eq!(
        shortest(&v, "Old.md", "New.md", text),
        "[[Missing]] [[Twin]] [[#Head]] [[New]]"
    );
    assert_eq!(
        shortest(&v, "d/Twin.md", "d/Other.md", "[[Twin]] [[e/Twin]]"),
        "[[Twin]] [[e/Twin]]"
    );
}

#[test]
fn a_moved_note_updates_its_own_links() {
    let vault = files(&["a.md", "d/Old.md", "d/Sib.md"]);
    let texts = HashMap::from([(
        "d/Old.md".to_string(),
        "[[Old#H]] [s](Sib.md) [[Sib]]".to_string(),
    )]);
    let got = plan(
        &vault,
        &mv("d/Old.md", "e/New.md"),
        LinkFormat::Shortest,
        &[],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(got.len(), 1);
    assert_eq!(
        (got[0].from.as_str(), got[0].to.as_str()),
        ("d/Old.md", "e/New.md")
    );
    // `Sib.md` still resolves from e/ by its name, so only the wikilink to the note itself changes.
    assert_eq!(got[0].content, "[[New#H]] [s](Sib.md) [[Sib]]");
    assert_eq!(got[0].links, 1);
}

#[test]
fn a_moved_note_keeps_relative_markdown_links_working() {
    let vault = files(&["d/Old.md", "d/Sib.md"]);
    let texts = HashMap::from([(
        "d/Old.md".to_string(),
        "[s](./Sib.md) [t](../d/Sib.md)".to_string(),
    )]);
    let got = plan(
        &vault,
        &mv("d/Old.md", "e/Old.md"),
        LinkFormat::Relative,
        &[],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(got[0].content, "[s](../d/Sib.md) [t](../d/Sib.md)");
}

#[test]
fn a_folder_move_rewrites_links_to_every_note_in_it() {
    let vault = files(&["a.md", "dir/One.md", "dir/sub/Two.md"]);
    let moves = moves_of(&vault, "dir", "moved");
    assert_eq!(moves.len(), 2);
    let texts = HashMap::from([(
        "a.md".to_string(),
        "[[dir/One]] [[Two|2]] ![[sub/Two]]".to_string(),
    )]);
    let got = plan(
        &vault,
        &moves,
        LinkFormat::Absolute,
        &["a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    assert_eq!(
        got[0].content,
        "[[moved/One]] [[moved/sub/Two|2]] ![[moved/sub/Two]]"
    );
    assert_eq!(got[0].links, 3);
}

#[test]
fn notes_without_changes_are_not_returned() {
    let vault = files(&["a.md", "Old.md", "b.md"]);
    let texts = HashMap::from([("a.md".to_string(), "[[b]]".to_string())]);
    let got = plan(
        &vault,
        &mv("Old.md", "New.md"),
        LinkFormat::Shortest,
        &["a.md".to_string()],
        |p| texts.get(p).cloned(),
    );
    assert!(got.is_empty());
}

#[test]
fn the_link_format_serializes_in_lowercase() {
    let names: Vec<String> = [
        LinkFormat::Shortest,
        LinkFormat::Relative,
        LinkFormat::Absolute,
    ]
    .iter()
    .map(|f| serde_json::to_string(f).unwrap())
    .collect();
    assert_eq!(names, [r#""shortest""#, r#""relative""#, r#""absolute""#]);
}

fn vault(name: &str, notes: &[(&str, &str)]) -> TestDir {
    let root = TestDir::new(&format!("nixe-relink-{name}-"));
    for (path, text) in notes {
        let p = root.join(path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
    root
}

#[test]
fn renames_on_disk_and_updates_the_referring_notes() {
    let root = vault(
        "disk",
        &[
            ("Old.md", "# Old\n[[Old#Old]] itself\n"),
            ("a.md", "see [[Old|the note]] and [[Other]]\n"),
            ("sub/b.md", "![[Old]] [x](../Old.md)\n"),
            ("c.md", "no links\n"),
        ],
    );
    let seen = std::cell::RefCell::new(Vec::new());
    let changes = rename_with_links(&root, &root.join("Old.md"), &root.join("New.md"), |t| {
        seen.borrow_mut().extend(t.iter().cloned());
        Some(vec!["a.md".into(), "sub/b.md".into()])
    })
    .unwrap();
    assert_eq!(*seen.borrow(), ["Old.md"]);
    let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
    assert!(!root.join("Old.md").exists());
    assert_eq!(read("New.md"), "# Old\n[[New#Old]] itself\n");
    assert_eq!(read("a.md"), "see [[New|the note]] and [[Other]]\n");
    assert_eq!(read("sub/b.md"), "![[New]] [x](New.md)\n");
    assert_eq!(read("c.md"), "no links\n");
    let mut paths: Vec<_> = changes.iter().map(|c| c.path.as_str()).collect();
    paths.sort_unstable();
    assert_eq!(paths, ["New.md", "a.md", "sub/b.md"]);
}

#[test]
fn without_an_index_every_note_is_checked() {
    let root = vault(
        "noindex",
        &[("Old.md", ""), ("a.md", "[[Old]]"), ("b.md", "[[Old]]")],
    );
    rename_with_links(&root, &root.join("Old.md"), &root.join("New.md"), |_| None).unwrap();
    assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "[[New]]");
    assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "[[New]]");
}

#[test]
fn a_folder_rename_previews_and_rewrites() {
    let root = vault(
        "folder",
        &[
            ("dir/One.md", "x"),
            ("dir/Two.md", "[[One]]"),
            ("a.md", "[[dir/One]] [[Two]]"),
        ],
    );
    let referrers = |_: &[String]| Some(vec!["a.md".to_string()]);
    let preview = preview(&root, &root.join("dir"), &root.join("new"), referrers);
    // dir/Two.md moves and links to One, which moves along: nothing to rewrite there.
    assert_eq!(
        preview,
        vec![Change {
            path: "a.md".into(),
            links: 1
        }]
    );
    assert!(root.join("dir").exists(), "a preview changes nothing");
    rename_with_links(&root, &root.join("dir"), &root.join("new"), referrers).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("a.md")).unwrap(),
        "[[One]] [[Two]]"
    );
}

#[test]
fn a_failed_rename_writes_nothing() {
    let root = vault(
        "fail",
        &[("Old.md", ""), ("Taken.md", ""), ("a.md", "[[Old]]")],
    );
    let err = rename_with_links(&root, &root.join("Old.md"), &root.join("Taken.md"), |_| {
        None
    });
    assert!(err.is_err());
    assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "[[Old]]");
}

#[test]
fn a_note_saved_between_read_and_write_keeps_the_saved_text() {
    let root = vault(
        "saved",
        &[
            ("Old.md", "[[Old]]"),
            ("a.md", "[[Old]]"),
            ("b.md", "[[Old]]"),
        ],
    );
    let (from, to) = (root.join("Old.md"), root.join("New.md"));
    let planned = plan_renaming(&root, &from, &to, |_| None);
    fs::write(root.join("Old.md"), "[[Old]] moved, saved").unwrap();
    fs::write(root.join("a.md"), "[[Old]] saved").unwrap();
    fs::write(root.join("b.md"), "link removed").unwrap();
    let done = finish_rename(&root, &from, &to, planned).unwrap();
    let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
    assert_eq!(read("New.md"), "[[New]] moved, saved");
    assert_eq!(read("a.md"), "[[New]] saved");
    assert_eq!(read("b.md"), "link removed");
    assert_eq!(done.unlinked, None);
    assert_eq!(done.changes.len(), 2);
}

#[test]
fn rewrites_the_link_below_code_in_a_quote_or_a_list_and_none_inside() {
    for (block, note) in crate::vault::meta::cases::notes() {
        let got = shortest(&["a.md", "Old.md"], "Old.md", "New.md", &note);
        assert_eq!(
            got,
            format!("{block}{}", note[block.len()..].replace("Old", "New"))
        );
    }
}

/// The four forms of #1850 with `name` as destination, among text that must stay.
fn four_forms(paren: &str, angle: &str) -> String {
    format!(
        "![alt (1)]({paren} \"Title (1)\") ![a](<{angle}> 't')\n\
         [r]: {paren} \"Title\"\n[s]: <{angle}>\n\
         <img alt=\"shot(1).png\" src=\"{paren}\" width=\"3\">"
    )
}

#[test]
fn renames_and_moves_the_forms_with_parentheses() {
    let text = four_forms("shot(1).png", "shot(1).png");
    for (to, paren, angle) in [
        ("shot(2).png", "shot%282%29.png", "shot(2).png"),
        ("my shot.png", "my%20shot.png", "my shot.png"),
        ("d/shot(1).png", "shot%281%29.png", "shot(1).png"),
    ] {
        // A move keeps the name, so only an absolute link names the folder.
        let format = LinkFormat::Shortest;
        let got = run(&["a.md", "shot(1).png"], "shot(1).png", to, format, &text);
        if to.starts_with("d/") {
            assert_eq!(got, text);
            let got = run(
                &["a.md", "shot(1).png"],
                "shot(1).png",
                to,
                LinkFormat::Absolute,
                &text,
            );
            assert_eq!(got, four_forms("d/shot%281%29.png", "d/shot(1).png"));
        } else {
            assert_eq!(got, four_forms(paren, angle), "{to}");
        }
    }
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
    let got = shortest(&["a.md", "a.png"], "a.png", "b.png", text);
    assert_eq!(got, text);
}

#[test]
fn leaves_what_the_index_does_not_list_alone() {
    let text = "![](a.png junk) <img data-src=\"a.png\"> <img alt=\"a.png\"> [^1]: a.png\n[r]: https://x.org/a.png\n![](//a.png)";
    let got = shortest(&["a.md", "a.png"], "a.png", "b.png", text);
    assert_eq!(got, text);
}

#[test]
fn a_moved_note_keeps_a_link_that_still_reads_right_as_written() {
    let got = plan(
        &files(&["d/a.md", "shot (1).png"]),
        &mv("d/a.md", "e/a.md"),
        LinkFormat::Shortest,
        &[],
        |_| Some("<img src=\"shot (1).png\">\n[r]: shot(1).png".to_string()),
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
