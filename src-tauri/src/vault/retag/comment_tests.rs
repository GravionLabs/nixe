use super::tests::renamed;

#[test]
fn indented_code_behind_an_underlined_comment_line_stays_as_it_is() {
    for underline in ["===", "--"] {
        for note in [
            format!("%%c%%\n{underline}\n    #work\n"),
            format!("> %%c%%\n> {underline}\n>     #work\n"),
            format!("- %%c%%\n  {underline}\n      #work\n"),
            format!("[a]: b\n%%c%%\n{underline}\n    #work\n"),
        ] {
            assert_eq!(renamed(&note, "work", "job"), None, "{note}");
        }
    }
}
