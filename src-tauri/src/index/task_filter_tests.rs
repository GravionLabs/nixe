//! The task filter: tags, text, path, `done` and the template folder (#2073).

use rusqlite::Connection;

use super::tests::{run, setup, write, Vault};
use crate::index::tasks::{tasks, TaskFilter};

const WRITE: &str = "Work/Plan.md:4 Write it";
const READ: &str = "Work/Plan.md:9 Read it #urgent";
const CALL: &str = "Work/Plan.md:10 Call back #Urgent/now";
const UEBUNG: &str = "Home.md:2 Übung machen #Üben";
const KEPT: &str = "Templates2/Day.md:1 kept";
const TEMPLATE: &str = "Templates/Day.md:1 from the template";

/// A vault with frontmatter tags, tags on task lines, umlauts and a template folder.
fn vault(name: &str) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    write(
        &root,
        "Work/Plan.md",
        "---\ntags: [Project/Nixe]\n---\n- [ ] Write it\n\n## Later\n\nAbout #idea.\n- [x] Read it #urgent\n- [ ] Call back #Urgent/now\n",
    );
    write(&root, "Home.md", "# Home\n- [ ] Übung machen #Üben\n");
    write(&root, "Templates/Day.md", "- [ ] from the template\n");
    write(&root, "Templates2/Day.md", "- [ ] kept\n");
    run(&mut conn, &root);
    (root, conn)
}

/// The rows `filter` lets through as `path:line text`, template folder `Templates` left out.
fn listed(conn: &Connection, filter: TaskFilter) -> Vec<String> {
    tasks(conn, &filter, Some("Templates"))
        .unwrap()
        .into_iter()
        .map(|t| format!("{}:{} {}", t.path, t.line, t.text))
        .collect()
}

fn tagged(tags: &[&str]) -> TaskFilter {
    TaskFilter {
        tags: tags.iter().map(|t| t.to_string()).collect(),
        ..Default::default()
    }
}

fn texted(text: &str) -> TaskFilter {
    TaskFilter {
        text: text.into(),
        ..Default::default()
    }
}

fn pathed(path: &str) -> TaskFilter {
    TaskFilter {
        path: path.into(),
        ..Default::default()
    }
}

#[test]
fn a_tag_of_the_line_matches_its_tasks() {
    let (_root, conn) = vault("filter-line-tag");
    assert_eq!(listed(&conn, tagged(&["urgent"])), [CALL]);
}

#[test]
fn a_tag_of_the_frontmatter_matches_every_task_of_the_note() {
    let (_root, conn) = vault("filter-frontmatter-tag");
    assert_eq!(listed(&conn, tagged(&["project"])), [WRITE, CALL]);
}

#[test]
fn a_nested_tag_matches_its_parent_and_not_the_reverse() {
    let (_root, conn) = vault("filter-nested");
    assert_eq!(listed(&conn, tagged(&["project/nixe"])), [WRITE, CALL]);
    assert_eq!(listed(&conn, tagged(&["urgent/now"])), [CALL]);
    assert_eq!(listed(&conn, tagged(&["now"])), Vec::<String>::new());
}

#[test]
fn a_leading_hash_and_a_trailing_slash_in_the_filter_are_ignored() {
    let (_root, conn) = vault("filter-hash");
    let mut done = tagged(&["#URGENT"]);
    done.done = true;
    assert_eq!(listed(&conn, done), [READ, CALL]);
    assert_eq!(listed(&conn, tagged(&["urgent/"])), [CALL]);
}

#[test]
fn tags_match_case_insensitively() {
    let (_root, conn) = vault("filter-case");
    assert_eq!(listed(&conn, tagged(&["URGENT"])), [CALL]);
    assert_eq!(listed(&conn, tagged(&["PROJECT/NIXE"])), [WRITE, CALL]);
}

#[test]
fn umlaut_tags_match_in_any_case() {
    let (_root, conn) = vault("filter-umlaut");
    assert_eq!(listed(&conn, tagged(&["üben"])), [UEBUNG]);
    assert_eq!(listed(&conn, tagged(&["ÜBEN"])), [UEBUNG]);
}

#[test]
fn several_tags_must_all_match() {
    let (_root, conn) = vault("filter-several");
    assert_eq!(listed(&conn, tagged(&["project/nixe", "urgent"])), [CALL]);
    assert_eq!(
        listed(&conn, tagged(&["urgent", "üben"])),
        Vec::<String>::new()
    );
}

#[test]
fn a_part_of_a_tag_or_a_tag_of_a_plain_word_matches_nothing() {
    let (_root, conn) = vault("filter-part");
    assert_eq!(listed(&conn, tagged(&["urg"])), Vec::<String>::new());
    assert_eq!(listed(&conn, tagged(&["nixe"])), Vec::<String>::new());
    // `#idea` sits on a line that is not a task.
    assert_eq!(listed(&conn, tagged(&["idea"])), Vec::<String>::new());
    assert_eq!(listed(&conn, tagged(&[""])), Vec::<String>::new());
}

#[test]
fn text_matches_case_insensitively_inside_the_task() {
    let (_root, conn) = vault("filter-text");
    assert_eq!(listed(&conn, texted("CALL BACK")), [CALL]);
    assert_eq!(listed(&conn, texted("übung")), [UEBUNG]);
    assert_eq!(listed(&conn, texted("ÜBUNG")), [UEBUNG]);
}

#[test]
fn text_matching_nothing_gives_an_empty_list() {
    let (_root, conn) = vault("filter-text-none");
    assert_eq!(listed(&conn, texted("nothing")), Vec::<String>::new());
    assert_eq!(listed(&conn, texted("half")), Vec::<String>::new());
}

#[test]
fn a_path_prefix_limits_the_notes() {
    let (_root, conn) = vault("filter-path");
    assert_eq!(listed(&conn, pathed("Work/")), [WRITE, CALL]);
    assert_eq!(listed(&conn, pathed("./Work/")), [WRITE, CALL]);
    assert_eq!(listed(&conn, pathed("Home")), [UEBUNG]);
}

#[test]
fn done_tasks_are_listed_only_with_done() {
    let (_root, conn) = vault("filter-done");
    assert!(!listed(&conn, TaskFilter::default()).contains(&READ.to_string()));
    let all = TaskFilter {
        done: true,
        ..Default::default()
    };
    assert_eq!(listed(&conn, all), [UEBUNG, KEPT, WRITE, READ, CALL]);
}

#[test]
fn the_template_folder_is_left_out_and_its_siblings_are_not() {
    let (_root, conn) = vault("filter-template");
    let everything = |template: Option<&str>| -> Vec<String> {
        tasks(&conn, &TaskFilter::default(), template)
            .unwrap()
            .into_iter()
            .map(|t| format!("{}:{} {}", t.path, t.line, t.text))
            .collect()
    };
    assert_eq!(everything(None), [UEBUNG, TEMPLATE, KEPT, WRITE, CALL]);
    assert_eq!(everything(Some("Templates")), [UEBUNG, KEPT, WRITE, CALL]);
}

#[test]
fn every_rule_combines_with_the_others() {
    let (_root, conn) = vault("filter-combined");
    let filter = TaskFilter {
        text: "call".into(),
        path: "./Work/".into(),
        tags: vec!["urgent".into()],
        done: true,
    };
    assert_eq!(listed(&conn, filter), [CALL]);
    let no_match = TaskFilter {
        text: "call".into(),
        path: "Home".into(),
        ..Default::default()
    };
    assert_eq!(listed(&conn, no_match), Vec::<String>::new());
}

#[test]
fn an_empty_vault_has_no_tasks() {
    let (_root, conn) = setup("filter-empty");
    assert_eq!(listed(&conn, TaskFilter::default()), Vec::<String>::new());
}
