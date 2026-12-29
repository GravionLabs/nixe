use super::super::extract;

/// The results are those of the reader.
#[test]
fn a_fence_behind_the_marker_of_a_footnote_opens_code() {
    for text in [
        "[^1]: ```\n    #x\n    ```",
        "[^1]:```js\n    #x",
        "[^1]:\t~~~\n\n    #x\n    ~~~",
        "text\n[^1]: ```\n    #x",
        "> [^1]: ```\n>     #x\n>     ```",
        "- [^1]: ```\n      #x\n      ```",
        "[^1]: - ```\n        #x",
        "- ```\n```\n```\n    #x",
        // A line that is indented by 4 in its container closes no fence.
        "- ```md\n  1. step\n\n      ```\n  #x\n  ```",
        "- a\n\n  ```\n      ```\n  #x",
        "- a\n\n   ```\n      ```\n  #x",
        "> ```md\n> - a\n>     ```\n> #x\n> ```",
        ">   ```\n>     ```\n> #x",
        "[^1]: ```md\n    - a\n        ```\n    #x\n    ```",
        "[^1]: a\n\n    ```\n        ```\n    #x",
        // The first block ends with its item, so the last line but one opens another.
        "- ```\n[^1]:        ```\n\n   ```\n   #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in [
        "[^1]: ```\n    a\n    ```\n    #x",
        "[^1]: ```\n    a\n#x",
        "[^1]: ``` `\n    #x",
        "> a\n[^1]: ```\n#x",
        "- ```\n     ```\n  #x",
        "- a\n\n  ```\n     ```\n  #x",
        "- a\n\n  ```\n  b\n#x",
        // Left of the item and far right of the one around it, the fence is indented code.
        "   1. a\n     ```\n#x",
        "> ```\n>    ```\n> #x",
        "[^1]: ```\n       ```\n    #x",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

#[test]
fn indented_code_holds_no_tag() {
    for text in [
        "    #x",
        "\t#x",
        "text\n\n    #x\n",
        "text\r\n\r\n    #x\r\n",
        "text\n\n    a\n\n    #x",
        "text\n\n    - #x",
        "text\n\n    > #x",
        "# H\n    #x",
        "***\n    #x",
        "#\n    #x",
        "# \n    #x",
        "> ###\n>     #x",
        "text\n#\n    #x",
        "| a | b |\n| --- | --- |\n| c | d |\n    #x",
        "| a | b |\n| --- | --- |\n    #x",
        "- | a |\n  | - |\n  | b |\n      #x",
        "- a\n\n      #x\n",
        "-     #x",
        "- a\n  - b\n\n        #x",
        "1000000. a\n\n      #x",
        "[a]: b\n    #x",
        "> [a]:\n> b\n> 'c'\n>     #x",
        "[a]: b\n[c]: d\n    #x",
        "- <!-- a\n>     #x",
        "- \n\n    #x",
        "> - a\n      \n>     #x",
        "- <!-- a\n-     #x",
        ">     #x",
        "> a\n>\n>     #x",
        "> - a\n\n>     #x",
        "> a\n    \n    #x",
        "- a\n```\nb\n```\n\n    #x",
        "[^1]: a\n\n        #x",
        "  1. a\n    > #x",
        "  1. a\n    [^1]: #x",
        "> a\n      > ```\n      > #x",
        " [^1]: a\n\n        #x",
        "  [^1]: a\n\n        #x",
        "   [^1]: a\n\n        #x",
        "- a\n\n   [^1]: b\n\n          #x",
        "> [^1]: a\n>\n>         #x",
        "[^1]:         #x",
        "%%a%%\n    #x",
        "<!-- a -->\n    #x",
        "<!--\n\n#x\n\n    -->",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
}

#[test]
fn an_indented_line_that_is_no_code_keeps_its_tag() {
    for text in [
        "text\n    #x",
        "> text\n    #x",
        "- a\n      #x",
        "   #x",
        "- a\n\n    #x",
        "1. a\n\n   - b\n\n        #x",
        ">\t#x",
        "> - a\n>\n>   #x",
        "[^1]: a\n\n    #x",
        "   [^1]: a\n\n    #x",
        "  [^1]: a\n\n       #x",
        "- a\n\n   [^1]: b\n\n         #x",
        "[^1]:       #x",
        "text\n\n    %% `\n\n#x `",
        "text\n\n    a\n#x",
        "[a]: b c\n    #x",
        "- [a]: b\n    #x",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

/// A line that ends a paragraph in nested containers may stand left of several of them. The
/// results are those of the reader.
#[test]
fn a_line_left_of_nested_containers_is_measured_from_the_one_it_stands_in() {
    for text in [
        "> > a\n    - #x",
        "> > a\n    1. #x",
        "> > a\n    2. #x",
        "  1. - a\n    - #x",
        "  1. [a]: b\n    #x",
        "   - > a\n    > #x",
        "  1. 1. a\n    1. #x",
        ">  - > a\n      1. #x",
        "- [a]: b\nc\n\n    #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in [
        "> a\n    - #x",
        "> > a\n    #x",
        "> > - a\n    > #x",
        "> > a\n   - #x",
        "> - a\n    - #x",
        "- - a\n  - #x",
        "- - a\n    - #x",
        "   - > a\n     > #x",
        " [a]: b\n-    \n     #x",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

/// As above, the results are those of the reader.
#[test]
fn the_markers_behind_that_of_a_footnote_count() {
    for text in [
        "[^1]: -     #x",
        "[^1]: >     #x",
        "[^1]: 1.     #x",
        "[^1]: - >     #x",
        "[^1]: [^2]:     #x",
        "- [^1]: -     #x",
        "[^1]: - a\n\n            #x",
        "[^1]: > ```\n    > #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in [
        "[^1]: - #x",
        "[^1]: >    #x",
        "[^1]: - a\n\n      #x",
        "[^1]: \n\n\n     #x",
        "[^1]: > ```\n> #x",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

/// As above, the results are those of the reader.
#[test]
fn a_fence_in_a_quote_ends_with_the_item_around_the_quote() {
    for text in [
        "- > ```\n> ```\n> #x\n> ```",
        "1. > ~~~\n > ~~~\n > #x",
        "- > ```\n  > ```\n  > ```\n  > #x",
        "- > ```\n  > #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in ["- > ```\n> #x", "- > ```\n  > ```\n  > #x"] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
    // The links are read by `CodeLines`, which sees the same block.
    assert_eq!(extract("- > ```\n> [[a]]").links.len(), 1);
    assert!(extract("- > ```\n> ```\n> [[a]]").links.is_empty());
    assert!(extract("- > ```\n  > [[a]]").links.is_empty());
}

/// As above, the results are those of the reader.
#[test]
fn a_table_behind_another_list_marker_stands_around_that_marker() {
    for (text, tags) in [
        ("* a\n- `b | c\n-|-\n#x` | d", ["x"].as_slice()),
        ("* a\n* `b | c\n-|-\n#x` | d", [].as_slice()),
        ("    a | b\n-|-\n    #x", ["x"].as_slice()),
    ] {
        assert_eq!(extract(text).tags, tags, "{text}");
    }
}

/// As above, the results are those of the reader.
#[test]
fn a_title_of_a_definition_goes_on_left_of_its_container() {
    for text in [
        "- [a]: b\n\"t\n#x\"",
        "> [a]: b\n'see the\n#x tag'",
        "- [a]:\nb\n'\n#x'",
        "[a]: b\n    \"t\n#x\"",
        "[a]: b\n\"t\n===\n#x\"",
        "[a]: b \"t\n===\n#x\"",
        "[a]: b\n\"t\n#x\"\n    #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in [
        // The title never closes, or something follows it.
        "- [a]: b\n\"t\n#x",
        "> [a]: b\n'see the\n#x tag",
        "- [a]: b\n\"t\n#x\" c",
        "- [a]: b\n\"t\n\n#x\"",
        // Any item ends a definition, and so does a block of HTML.
        "[a]: b\n\"t\n2. #x\"",
        "[a]: b\n\"#x\n<div>\"",
        "[a]: b\n(t\n#x (\n)",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

/// As above, the results are those of the reader.
#[test]
fn a_comment_behind_a_definition_is_a_block_of_its_own() {
    for text in [
        "[a]: b\n%%c%%\n    #x",
        "[a]: b\n%%\nnote\n%%\n    #x",
        "[a]: b 't'\n[c]: d\n%%c%%\n    #x",
        "> [a]: b\n> %%c%%\n>     #x",
    ] {
        assert!(extract(text).tags.is_empty(), "{text}");
    }
    for text in [
        "text\n%%c%%\n    #x",
        "[a]: b c\n%%c%%\n    #x",
        "[a]: b\n%%c%% d\n    #x",
        "[a]: b\n%%c%%\n#x",
    ] {
        assert_eq!(extract(text).tags, ["x"], "{text}");
    }
}

#[test]
fn many_definitions_and_a_long_title_are_read_quickly() {
    let start = std::time::Instant::now();
    let many = "[a]: b\n".repeat(20_000);
    let long = format!("[a]: b\n\"{}#x\"", "t\n".repeat(20_000));
    let open = format!("[a]: b\n(t\n{}#x", "[a]: b\n".repeat(20_000));
    assert!(extract(&format!("{many}\n    #x")).tags.is_empty());
    assert!(extract(&long).tags.is_empty());
    assert_eq!(extract(&open).tags, ["x"]);
    assert!(start.elapsed().as_secs() < 10, "{:?}", start.elapsed());
}

/// As above, the results are those of the reader.
#[test]
fn an_underlined_comment_line_is_a_heading_before_indented_code() {
    for underline in ["===", "--"] {
        for text in [
            format!("%%c%%\n{underline}\n    #work"),
            format!("> %%c%%\n> {underline}\n>     #work"),
            format!("- %%c%%\n  {underline}\n      #work"),
            format!("[a]: b\n%%c%%\n{underline}\n    #work"),
            format!("%%c%%\nmore\n{underline}\n    #work"),
            format!("%%\nnote\n%%\n{underline}\n    #work"),
        ] {
            assert!(extract(&text).tags.is_empty(), "{text}");
        }
    }
}

/// As above, the results are those of the reader.
#[test]
fn a_comment_line_without_an_underline_stays_a_comment() {
    for text in [
        "%%c%%\n#work",
        "%%c%%\ntext #work",
        "%%c%%\n\n===\n#work",
        // The underline is not in the quote, so it is no underline of this line.
        "> %%c%%\n===\n\n#work",
        "> %%c%%\n---\n#work",
    ] {
        assert_eq!(extract(text).tags, ["work"], "{text}");
    }
}

/// As above, the results are those of the reader.
#[test]
fn a_tag_in_an_underlined_comment_heading_or_behind_its_code_is_found() {
    for underline in ["===", "--"] {
        for text in [
            format!("%%c%% #work\n{underline}"),
            format!("%%c%%\n#work\n{underline}"),
            format!("%%c%%\n{underline}\n#work"),
            format!("%%c%%\n{underline}\n    code\n\n#work"),
            format!("> %%c%%\n> {underline}\n>     code\n> #work"),
        ] {
            assert_eq!(extract(&text).tags, ["work"], "{text}");
        }
    }
}

#[test]
fn many_comment_lines_are_read_quickly() {
    let start = std::time::Instant::now();
    let many = "%%c%%\n".repeat(20_000);
    assert_eq!(extract(&format!("{many}#x\n\n===")).tags, ["x"]);
    assert!(extract(&format!("{many}===\n    #x")).tags.is_empty());
    assert!(start.elapsed().as_secs() < 10, "{:?}", start.elapsed());
}
