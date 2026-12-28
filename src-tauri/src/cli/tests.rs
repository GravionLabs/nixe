use super::*;

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

#[test]
fn only_a_leading_subcommand_name_skips_the_viewer() {
    assert!(is_subcommand(&args(&["search", "x"])));
    assert!(is_subcommand(&args(&["tags"])));
    assert!(is_subcommand(&args(&["tasks"])));
    assert!(!is_subcommand(&args(&["./tasks"])));
    assert!(USAGE.contains("nixe tasks [text]"));
    assert!(is_subcommand(&args(&["vault", "profiles"])));
    assert!(!is_subcommand(&args(&["./vault"])));
    assert!(USAGE.contains("nixe vault setup <profile>"));
    assert!(!is_subcommand(&args(&[])));
    assert!(!is_subcommand(&args(&["-"])));
    assert!(!is_subcommand(&args(&["notes.md"])));
    assert!(!is_subcommand(&args(&["./search"])));
    assert!(!is_subcommand(&args(&["--vault", "x", "search"])));
}

#[test]
fn version_prints_the_version_plain_or_as_json() {
    let v = env!("CARGO_PKG_VERSION");
    assert!(is_subcommand(&args(&["version"])));
    assert!(USAGE
        .lines()
        .any(|l| l.trim_start().starts_with("nixe version")));
    let (mut out, mut err) = (Vec::new(), Vec::new());
    assert_eq!(run_version(&[], &mut out, &mut err), 0);
    assert_eq!(String::from_utf8(out).unwrap(), format!("{v}\n"));
    let mut out = Vec::new();
    assert_eq!(run_version(&args(&["--json"]), &mut out, &mut err), 0);
    assert_eq!(
        String::from_utf8(out).unwrap(),
        format!("{{\"version\":\"{v}\"}}\n")
    );
    assert!(err.is_empty());
}

#[test]
fn version_refuses_other_arguments() {
    let (mut out, mut err) = (Vec::new(), Vec::new());
    assert_eq!(run_version(&args(&["--help"]), &mut out, &mut err), 2);
    assert!(out.is_empty());
    assert!(String::from_utf8(err).unwrap().contains("nixe version"));
}

#[test]
fn options_accept_an_equals_sign() {
    let p = parse(&args(&[
        "--vault=v",
        "--tag=a",
        "--tag",
        "b",
        "q",
        "--json",
    ]))
    .unwrap();
    assert_eq!(p.vaults, ["v"]);
    assert_eq!(p.tags, ["a", "b"]);
    assert_eq!(p.positional, ["q"]);
    assert!(p.json);
    assert!(parse(&args(&["--vault"])).is_err());
}

#[test]
fn every_subcommand_has_a_usage_line() {
    for name in SUBCOMMANDS.iter().chain(&["export"]) {
        let listed = USAGE.lines().any(|line| {
            let line = line.trim_start().trim_start_matches("usage:").trim_start();
            line.strip_prefix("nixe ")
                .and_then(|rest| rest.strip_prefix(name))
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
        });
        assert!(listed, "{name}");
    }
}
