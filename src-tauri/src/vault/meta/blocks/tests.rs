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
