use super::*;
use crate::test_dir::TestDir;
use std::fs;

fn temp_dir(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-test-{name}-"))
}

#[test]
fn cli_args_resolve_relative_files() {
    let root = temp_dir("args");
    fs::write(root.join("README.md"), "# hi").unwrap();
    let args = vec![
        "nixe".into(),
        "--verbose".into(),
        "missing.md".into(),
        "README.md".into(),
    ];
    assert_eq!(
        path_from_args(&args, &root, None),
        Some(path_to_string(&root.join("README.md")))
    );
    let args = vec!["nixe".into(), ".".into()];
    assert_eq!(
        path_from_args(&args, &root, None),
        Some(path_to_string(&root))
    );
}

#[test]
fn dash_argument_resolves_to_captured_stdin() {
    let root = temp_dir("stdin");
    let args = vec!["nixe".into(), "-".into()];
    let file = root.join("nixe-stdin/stdin.md");
    assert_eq!(path_from_args(&args, &root, Some(&file)), None);
    piped::write(&file, b"# piped").unwrap();
    assert_eq!(
        path_from_args(&args, &root, Some(&file)),
        Some(path_to_string(&file))
    );
    assert_eq!(path_from_args(&args, &root, None), None);
}

#[cfg(unix)]
#[test]
fn dash_argument_does_not_follow_a_symlink() {
    let root = temp_dir("stdin-link");
    let target = root.join("secret.md");
    fs::write(&target, "secret").unwrap();
    let file = root.join("stdin.md");
    std::os::unix::fs::symlink(&target, &file).unwrap();
    let args = vec!["nixe".into(), "-".into()];
    assert_eq!(path_from_args(&args, &root, Some(&file)), None);
}
