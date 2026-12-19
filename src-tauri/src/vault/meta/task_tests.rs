use super::*;

fn texts(note: &str) -> Vec<String> {
    extract(note).tasks.into_iter().map(|t| t.text).collect()
}

#[test]
fn every_list_marker_indent_and_quote_makes_a_task() {
    let note = "- [ ] a\n* [ ] b\n+ [ ] c\n1. [ ] d\n12) [ ] e\n    - [ ] f\n\t- [ ] g\n\
                > - [ ] h\n> > 1. [ ] i\n- [ ]";
    assert_eq!(
        texts(note),
        ["a", "b", "c", "d", "e", "f", "g", "h", "i", ""]
    );
}

#[test]
fn only_a_blank_or_an_x_in_the_box_is_a_task() {
    let tasks = extract(
        "- [ ] open\n- [x] done\n- [X] done too\n- [/] half\n- [-] dropped\n- [] none\n\
         -[ ] no space\n[ ] no list\n- text [ ] later\n- `[ ]` code",
    )
    .tasks;
    let got: Vec<(&str, bool)> = tasks.iter().map(|t| (t.text.as_str(), t.done)).collect();
    assert_eq!(got, [("open", false), ("done", true), ("done too", true)]);
}

#[test]
fn frontmatter_code_and_comments_hold_no_tasks() {
    let note = "---\nlist:\n  - [ ]\n---\n```\n- [ ] no\n```\n~~~\n- [ ] no\n~~~\n\
                %%\n- [ ] no\n%%\n%% - [ ] no %%\n%%\n- [ ] no %% - [ ] no\n- [ ] yes %% no %%";
    assert_eq!(texts(note), ["yes"]);
}

#[test]
fn code_in_a_quote_or_a_list_item_holds_no_tasks() {
    let note = "> ```\n> - [ ] no\n> ```\n> - [ ] quote\n\n> ```\n> - [ ] no\n\n- [ ] after\n\
                1. item\n\n    ```md\n    - [ ] no\n\n    - [ ] no\n    ```\n    - [ ] nested\n\
                - x\n    ```\n    - [ ] no\n- [ ] last";
    assert_eq!(texts(note), ["quote", "after", "nested", "last"]);
}

#[test]
fn a_fence_on_the_line_of_a_list_marker_holds_no_tasks() {
    for body in [
        "- ```sh\n  # no heading\n  - [ ] code\n  > - [ ] code\n  ```\n\n- [ ] real\n- [ ] real2",
        "1. ```bash\n   - [ ] code\n   ```\n- [ ] real\n- [ ] real2",
        "- a\n  - ~~~\n    - [ ] code\n    ~~~\n- [ ] real\n- [ ] real2",
        "- - ```\n    - [ ] code\n    ```\n- [ ] real\n- [ ] real2",
        "-\t```\n\t- [ ] code\n\t```\n- [ ] real\n- [ ] real2",
        "> - ```\n>   - [ ] code\n>   ```\n> - [ ] real\n\n- [ ] real2",
        "- > ```\n  > - [ ] code\n  > ```\n- [ ] real\n- [ ] real2",
        // Never closed: the fence ends with the list item.
        "- ```\n  - [ ] code\n- [ ] real\n- [ ] real2",
    ] {
        let meta = extract(body);
        let texts: Vec<_> = meta.tasks.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(texts, ["real", "real2"], "{body}");
        assert!(meta.headings.is_empty(), "{body}");
    }
}

#[test]
fn a_percent_comment_in_nested_code_hides_no_tasks() {
    for body in [
        "> ```mermaid\n> %% c\n> ```\n\n- [ ] real",
        "- a\n\n    ```mermaid\n    %% c\n    ```\n\n- [ ] real",
        "- ```mermaid\n  %% c\n  ```\n- [ ] real",
    ] {
        let meta = extract(body);
        let texts: Vec<_> = meta.tasks.iter().map(|t| t.text.as_str()).collect();
        assert_eq!(texts, ["real"], "{body}");
    }
}

#[test]
fn a_task_knows_its_line_heading_source_and_tags() {
    let note = "---\r\ntags: [work, home]\r\n---\r\n- [ ] first\r\n# One #inline\r\n## Two\r\n\
                text #elsewhere\r\n  - [x] second #Work/a and #home [[N#x]]\r\n";
    assert_eq!(
        extract(note).tasks,
        [
            Task {
                line: 4,
                done: false,
                text: "first".into(),
                source: "- [ ] first".into(),
                heading: None,
                tags: vec!["work".into(), "home".into()],
            },
            Task {
                line: 8,
                done: true,
                text: "second #Work/a and #home [[N#x]]".into(),
                source: "  - [x] second #Work/a and #home [[N#x]]".into(),
                heading: Some("Two".into()),
                tags: vec!["Work/a".into(), "home".into(), "work".into()],
            },
        ]
    );
}
