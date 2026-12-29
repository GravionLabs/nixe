//! One table of code blocks in quotes and lists, for the tests of every caller of `CodeLines`.

/// The line after each block: it is prose, so its link and its word `plan` count.
pub(crate) const BELOW: &str = "below [[Old]] plan";

/// `(block, note)`: a fenced block that holds a `%%` line, a link and the word `plan`, and the
/// note made of that block followed by `BELOW`. Every one once with `\n` and once with `\r\n`.
pub(crate) fn notes() -> Vec<(String, String)> {
    // What stands before the block, and what stands before each of its lines.
    let containers = [
        ("> [!note]\n", "> "),
        ("> > quoted\n", "> > "),
        ("- a\n\n", "  "),
        ("- a\n\n", "    "),
        ("- a\n  - b\n\n", "      "),
        ("> - a\n>\n", ">   "),
    ];
    let mut blocks = Vec::new();
    for fence in ["```", "~~~"] {
        for (head, indent) in containers {
            let lines = [
                &format!("{fence}mermaid"),
                "%% a comment",
                "[[Old]] plan",
                fence,
            ];
            let body: String = lines.iter().map(|l| format!("{indent}{l}\n")).collect();
            blocks.push(format!("{head}{body}"));
        }
        // The block opens on the line of the list marker.
        blocks.push(format!(
            "- {fence}\n  %% a comment\n  [[Old]] plan\n  {fence}\n"
        ));
        // And on the line of a footnote.
        blocks.push(format!(
            "[^1]: {fence}\n    %% a comment\n    [[Old]] plan\n    {fence}\n"
        ));
    }
    blocks
        .into_iter()
        .flat_map(|block| {
            let crlf = block.replace('\n', "\r\n");
            [(block, "\n"), (crlf, "\r\n")]
        })
        .map(|(block, end)| {
            let note = format!("{block}{end}{BELOW}{end}");
            (block, note)
        })
        .collect()
}

/// Real comments in a quote and in lists, and the text that stays around them.
pub(crate) const COMMENTED: &str =
    "> %% secret %% shown\n\n- a %% secret %%\n\n    %%\n    secret\n    %%\n\n> %%\n> secret\n> %%\n\nend\n";
