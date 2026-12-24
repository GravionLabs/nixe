use super::*;
use crate::test_dir::TestDir;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

pub(super) fn files(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

pub(super) fn sel(text: &str, part: &str) -> What {
    let at = text.find(part).unwrap();
    let start = text[..at].encode_utf16().count();
    What::Selection {
        start,
        end: start + part.encode_utf16().count(),
        expected: part.to_string(),
    }
}

fn texts(list: &[(&str, &str)]) -> HashMap<String, String> {
    list.iter()
        .map(|(p, t)| (p.to_string(), t.to_string()))
        .collect()
}

pub(super) fn content<'a>(plan: &'a Plan, path: &str) -> &'a str {
    &plan.writes.iter().find(|w| w.0 == path).unwrap().1
}

pub(super) fn extract_plan(
    vault: &[(&str, &str)],
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
) -> Result<Plan, String> {
    let t = texts(vault);
    let names: Vec<String> = vault.iter().map(|(p, _)| p.to_string()).collect();
    plan_extract(
        &names,
        LinkFormat::Shortest,
        source,
        what,
        target,
        embed,
        &names,
        |p| t.get(p).cloned(),
    )
}

pub(super) fn merge_plan(
    vault: &[(&str, &str)],
    source: &str,
    target: &str,
    format: LinkFormat,
) -> Result<Plan, String> {
    let t = texts(vault);
    let names: Vec<String> = vault.iter().map(|(p, _)| p.to_string()).collect();
    plan_merge(&names, format, source, target, &names, |p| {
        t.get(p).cloned()
    })
}

#[test]
fn utf16_offsets_become_byte_offsets() {
    let text = "a😀b𝄞c";
    // 😀 and 𝄞 are two UTF-16 units each.
    assert_eq!(utf16_range(text, 1, 3), Some((1, 5)));
    assert_eq!(utf16_range(text, 3, 4), Some((5, 6)));
    assert_eq!(utf16_range(text, 4, 7), Some((6, 11)));
    assert_eq!(utf16_range(text, 0, 7), Some((0, text.len())));
    assert_eq!(utf16_range(text, 2, 3), None, "splits a character");
    assert_eq!(utf16_range(text, 3, 3), None);
    assert_eq!(utf16_range(text, 3, 99), None);
}

#[test]
fn a_section_ends_at_the_next_heading_of_its_level_or_higher() {
    let text =
        "---\ntitle: x\n---\n# A\nintro\n## B\nbody\n```\n# not a heading\n```\n### C\ndeep\n## D\nend\n";
    let (s, e) = section_range(text, 6).unwrap();
    assert_eq!(
        &text[s..e],
        "## B\nbody\n```\n# not a heading\n```\n### C\ndeep\n"
    );
    let (s, e) = section_range(text, 4).unwrap();
    assert_eq!(s, text.find("# A").unwrap());
    assert_eq!(e, text.len());
    assert!(section_range(text, 5).is_none());
    assert!(section_range(text, 9).is_none());
}

#[test]
fn extracting_a_selection_into_a_new_note_leaves_a_link() {
    let source = "# Plan\nKeep this. Move this part. Keep that.\n";
    let plan = extract_plan(
        &[("Plan.md", source), ("Other.md", "[[Plan]]")],
        "Plan.md",
        &sel(source, "Move this part."),
        "Parts/Part.md",
        false,
    )
    .unwrap();
    assert_eq!(content(&plan, "Parts/Part.md"), "Move this part.\n");
    assert_eq!(
        content(&plan, "Plan.md"),
        "# Plan\nKeep this. [[Part]] Keep that.\n"
    );
    assert_eq!(plan.changes[0].action, Action::Create);
    assert_eq!(plan.changes[1].action, Action::Update);
    assert_eq!(plan.changes.len(), 2, "plain links to the source stay");
}

#[test]
fn the_embed_setting_leaves_an_embed() {
    let source = "one\ntwo\nthree\n";
    let plan = extract_plan(
        &[("a.md", source)],
        "a.md",
        &sel(source, "two\n"),
        "two.md",
        true,
    )
    .unwrap();
    assert_eq!(content(&plan, "a.md"), "one\n![[two]]\nthree\n");
    assert_eq!(content(&plan, "two.md"), "two\n");
}

#[test]
fn extracting_into_an_existing_note_appends() {
    let source = "x\nmove\n";
    let plan = extract_plan(
        &[("a.md", source), ("b.md", "# B\nold\n\n\n")],
        "a.md",
        &sel(source, "move"),
        "b.md",
        false,
    )
    .unwrap();
    assert_eq!(content(&plan, "b.md"), "# B\nold\n\nmove\n");
    assert_eq!(plan.changes[0].action, Action::Append);
    assert_eq!(content(&plan, "a.md"), "x\n[[b]]\n");
}

#[test]
fn extracting_a_heading_retargets_links_to_it() {
    let source = "# Top\nintro\n## Idea\nbody ^blk\n### Detail\nmore\n## Next\nend\n";
    let other = "see [[Source#Idea]] and [[Source#idea|alias]] and ![[Source#^blk]] \
                 and [[Source#Next]] and [[Source#Detail]] and [[Source]] and `[[Source#Idea]]`\n";
    let plan = extract_plan(
        &[("Source.md", source), ("Other.md", other)],
        "Source.md",
        &What::Heading { line: 3 },
        "Idea.md",
        false,
    )
    .unwrap();
    assert_eq!(
        content(&plan, "Idea.md"),
        "## Idea\nbody ^blk\n### Detail\nmore\n"
    );
    assert_eq!(
        content(&plan, "Source.md"),
        "# Top\nintro\n[[Idea]]\n## Next\nend\n"
    );
    assert_eq!(
        content(&plan, "Other.md"),
        "see [[Idea#Idea]] and [[Idea#idea|alias]] and ![[Idea#^blk]] \
         and [[Source#Next]] and [[Idea#Detail]] and [[Source]] and `[[Source#Idea]]`\n"
    );
    let other_change = plan.changes.iter().find(|c| c.path == "Other.md").unwrap();
    assert_eq!(other_change.links, 4);
}

#[test]
fn same_note_links_follow_the_text_in_both_directions() {
    let source = "# Top\nsee [[#Idea]] and [[#Top]]\n## Idea\nback to [[#Top]] and [[#Idea]] and [[#Idea#^x]]\n";
    let plan = extract_plan(
        &[("Source.md", source)],
        "Source.md",
        &What::Heading { line: 3 },
        "Idea.md",
        false,
    )
    .unwrap();
    // Staying: a link into the moved section names the target.
    assert_eq!(
        content(&plan, "Source.md"),
        "# Top\nsee [[Idea#Idea]] and [[#Top]]\n[[Idea]]\n"
    );
    // Moving: a link to what stayed names the source; a link inside the moved text stays.
    assert_eq!(
        content(&plan, "Idea.md"),
        "## Idea\nback to [[Source#Top]] and [[#Idea]] and [[#Idea#^x]]\n"
    );
}

#[test]
fn relative_markdown_links_are_recomputed_for_the_target() {
    let source = "text [img](pic.png) and [n](Other.md)\n";
    let plan = {
        let names = files(&["d/Source.md", "d/pic.png", "d/Other.md", "Root.md"]);
        plan_extract(
            &names,
            LinkFormat::Relative,
            "d/Source.md",
            &sel(source, "[img](pic.png)"),
            "e/New.md",
            false,
            &[],
            |p| (p == "d/Source.md").then(|| source.to_string()),
        )
        .unwrap()
    };
    assert_eq!(content(&plan, "e/New.md"), "[img](../d/pic.png)\n");
}

#[test]
fn crlf_and_bom_notes_keep_their_form() {
    // The editor sees "a\nb\nc" (no BOM, `\n` line ends).
    let source = "\u{feff}a\r\nb\r\nc";
    let what = What::Selection {
        start: 4,
        end: 5,
        expected: "c".into(),
    };
    let plan = extract_plan(&[("a.md", source)], "a.md", &what, "n.md", false).unwrap();
    assert_eq!(content(&plan, "a.md"), "\u{feff}a\r\nb\r\n[[n]]");
    assert_eq!(content(&plan, "n.md"), "c\n");
    let across = What::Selection {
        start: 1,
        end: 4,
        expected: "\nb\n".into(),
    };
    assert!(extract_plan(&[("a.md", source)], "a.md", &across, "n.md", false).is_ok());
}

#[test]
fn extract_refuses_bad_input() {
    let v = [("a.md", "abc\n"), ("b.md", "")];
    let ok = sel("abc\n", "abc");
    assert!(extract_plan(&v, "a.md", &ok, "a.md", false).is_err());
    assert!(extract_plan(&v, "a.md", &ok, "x.txt", false).is_err());
    assert!(extract_plan(&v, "a.md", &ok, "../x.md", false).is_err());
    assert!(extract_plan(&v, "a.md", &ok, ".trash/x.md", false).is_err());
    assert!(extract_plan(&v, "a.md", &ok, "B.md", false).is_err());
    let stale = What::Selection {
        start: 0,
        end: 3,
        expected: "xyz".into(),
    };
    assert!(extract_plan(&v, "a.md", &stale, "n.md", false).is_err());
    let blank = What::Selection {
        start: 3,
        end: 4,
        expected: "\n".into(),
    };
    assert!(extract_plan(&v, "a.md", &blank, "n.md", false).is_err());
    assert!(extract_plan(&v, "a.md", &What::Heading { line: 1 }, "n.md", false).is_err());
}

#[test]
fn merge_appends_rewrites_links_and_trashes_the_source() {
    let plan = merge_plan(
        &[
            ("From.md", "---\ntags: x\n---\n\n# From\ntext [[Into#H]]\n"),
            ("Into.md", "# Into\nhello\n"),
            (
                "Ref.md",
                "[[From]] [[From#H|a]] [[From#^b]] ![[From]] [t](From.md) [[Other]]\n",
            ),
            ("Plain.md", "[[Into]]\n"),
        ],
        "From.md",
        "Into.md",
        LinkFormat::Shortest,
    )
    .unwrap();
    assert_eq!(
        content(&plan, "Into.md"),
        "# Into\nhello\n\n# From\ntext [[Into#H]]\n"
    );
    assert_eq!(
        content(&plan, "Ref.md"),
        "[[Into]] [[Into#H|a]] [[Into#^b]] ![[Into]] [t](Into.md) [[Other]]\n"
    );
    assert_eq!(plan.trash.as_deref(), Some("From.md"));
    assert!(plan.writes.iter().all(|w| w.0 != "Plain.md"));
    let actions: Vec<_> = plan
        .changes
        .iter()
        .map(|c| (&c.path[..], c.action))
        .collect();
    assert_eq!(
        actions,
        vec![
            ("Into.md", Action::Append),
            ("Ref.md", Action::Update),
            ("From.md", Action::Trash)
        ]
    );
    assert_eq!(plan.changes[1].links, 5);
}

#[test]
fn merge_keeps_the_names_unique_after_the_merge() {
    // Only Into.md remains by that name, so the shortest form is the bare name.
    let plan = merge_plan(
        &[
            ("a/Note.md", "x"),
            ("b/Into.md", "y"),
            ("Ref.md", "[[a/Note]] [[Note]]\n"),
        ],
        "a/Note.md",
        "b/Into.md",
        LinkFormat::Shortest,
    )
    .unwrap();
    assert_eq!(content(&plan, "Ref.md"), "[[Into]] [[Into]]\n");
    let abs = merge_plan(
        &[
            ("a/Note.md", "x"),
            ("b/Into.md", "y"),
            ("Ref.md", "[[Note]]\n"),
        ],
        "a/Note.md",
        "b/Into.md",
        LinkFormat::Absolute,
    )
    .unwrap();
    assert_eq!(content(&abs, "Ref.md"), "[[b/Into]]\n");
}

#[test]
fn merge_rewrites_the_links_of_the_target_and_of_the_source_itself() {
    let plan = merge_plan(
        &[
            ("From.md", "self [[From#H]] back [[Into]]\n"),
            ("Into.md", "to [[From]]\n"),
        ],
        "From.md",
        "Into.md",
        LinkFormat::Shortest,
    )
    .unwrap();
    assert_eq!(
        content(&plan, "Into.md"),
        "to [[Into]]\n\nself [[Into#H]] back [[Into]]\n"
    );
}

#[test]
fn merge_refuses_bad_input() {
    let v = [("a.md", "a"), ("b.md", "b"), ("img.png", "")];
    let m = |s, t| merge_plan(&v, s, t, LinkFormat::Shortest);
    assert!(m("a.md", "a.md").is_err());
    assert!(m("a.md", "missing.md").is_err());
    assert!(m("img.png", "b.md").is_err());
    assert!(m("a.md", "img.png").is_err());
    assert!(m("a.md", "b.md").is_ok());
}

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-composer-{name}-"))
}

#[test]
fn merge_on_disk_writes_the_notes_and_trashes_the_source() {
    let root = tmp("merge");
    fs::write(root.join("From.md"), "from text\n").unwrap();
    fs::write(root.join("Into.md"), "into text\n").unwrap();
    fs::write(root.join("Ref.md"), "see [[From]]\n").unwrap();
    let (from, into) = (root.join("From.md"), root.join("Into.md"));
    let preview = preview_merge(
        &root,
        from.to_str().unwrap(),
        into.to_str().unwrap(),
        |_| None,
    )
    .unwrap();
    assert_eq!(preview.len(), 3);
    assert!(from.exists(), "a preview changes nothing");
    let changes = merge(
        &root,
        from.to_str().unwrap(),
        into.to_str().unwrap(),
        |_| None,
    )
    .unwrap();
    assert_eq!(changes, preview);
    assert_eq!(
        fs::read_to_string(&into).unwrap(),
        "into text\n\nfrom text\n"
    );
    assert_eq!(
        fs::read_to_string(root.join("Ref.md")).unwrap(),
        "see [[Into]]\n"
    );
    assert!(!from.exists());
    assert_eq!(
        fs::read_to_string(root.join(".trash/From.md")).unwrap(),
        "from text\n"
    );
}

#[test]
fn extract_on_disk_creates_the_folder_and_the_note() {
    let root = tmp("extract");
    let text = "# A\nkeep\n## B\nmove\n";
    fs::write(root.join("A.md"), text).unwrap();
    fs::write(root.join("Ref.md"), "[[A#B]]\n").unwrap();
    let source = root.join("A.md");
    let target = root.join("Sub/B.md");
    let what = What::Heading { line: 3 };
    let changes = extract(
        &root,
        source.to_str().unwrap(),
        &what,
        target.to_str().unwrap(),
        false,
        |_| None,
    )
    .unwrap();
    assert_eq!(changes.len(), 3);
    assert_eq!(fs::read_to_string(&target).unwrap(), "## B\nmove\n");
    assert_eq!(fs::read_to_string(&source).unwrap(), "# A\nkeep\n[[B]]\n");
    assert_eq!(
        fs::read_to_string(root.join("Ref.md")).unwrap(),
        "[[B#B]]\n"
    );
    // A second run on the same heading finds nothing to move.
    assert!(extract(
        &root,
        source.to_str().unwrap(),
        &what,
        target.to_str().unwrap(),
        false,
        |_| None
    )
    .is_err());
}

fn disk(notes: &[(&str, &str)]) -> TestDir {
    let root = TestDir::new("nixe-composer-saved-");
    for (path, text) in notes {
        fs::write(root.join(path), text).unwrap();
    }
    root
}

fn get(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap()
}

/// Plans the extraction of the heading on line 1 of `a.md` into `b.md`, lets `save` write
/// notes, then applies the plan.
fn extract_after_a_save(root: &Path, save: &[(&str, &str)]) -> Result<Vec<Change>, String> {
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let what = What::Heading { line: 1 };
    let planned =
        plan_extract_on_disk(root, &at("a.md"), &what, &at("b.md"), false, |_| None).unwrap();
    for (path, text) in save {
        fs::write(root.join(path), text).unwrap();
    }
    apply(root, planned)
}

#[test]
fn extract_keeps_notes_saved_between_read_and_write() {
    let root = disk(&[("a.md", "# H\nx\n# Rest\n"), ("b.md", "b\n")]);
    extract_after_a_save(
        &root,
        &[("a.md", "# H\nx\n# Rest\nsaved\n"), ("b.md", "b saved\n")],
    )
    .unwrap();
    assert_eq!(get(&root, "a.md"), "[[b]]\n# Rest\nsaved\n");
    assert_eq!(get(&root, "b.md"), "b saved\n\n# H\nx\n");
}

#[test]
fn extract_appends_to_a_target_created_meanwhile() {
    let root = disk(&[("a.md", "# H\nx\n")]);
    extract_after_a_save(&root, &[("b.md", "theirs\n")]).unwrap();
    assert_eq!(get(&root, "b.md"), "theirs\n\n# H\nx\n");
}

#[test]
fn extract_skips_a_source_whose_section_was_saved_meanwhile() {
    let root = disk(&[("a.md", "# H\nx\n")]);
    let error = extract_after_a_save(&root, &[("a.md", "# H\nx and more\n")]).unwrap_err();
    assert!(
        error.contains("a.md: changed meanwhile, skipped"),
        "{error}"
    );
    assert_eq!(get(&root, "a.md"), "# H\nx and more\n");
    assert_eq!(get(&root, "b.md"), "# H\nx\n");
}

#[test]
fn merge_keeps_notes_saved_between_read_and_write() {
    let root = disk(&[("a.md", "a\n"), ("b.md", "b\n"), ("c.md", "[[a]]\n")]);
    let at = |p: &str| root.join(p).to_string_lossy().into_owned();
    let planned = plan_merge_on_disk(&root, &at("a.md"), &at("b.md"), |_| None).unwrap();
    fs::write(root.join("a.md"), "a saved\n").unwrap();
    fs::write(root.join("b.md"), "b saved\n").unwrap();
    fs::write(root.join("c.md"), "[[a]] saved\n").unwrap();
    apply(&root, planned).unwrap();
    assert_eq!(get(&root, "b.md"), "b saved\n\na saved\n");
    assert_eq!(get(&root, "c.md"), "[[b]] saved\n");
    assert!(!root.join("a.md").exists());
}
