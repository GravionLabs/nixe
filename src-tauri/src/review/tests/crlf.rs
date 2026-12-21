//! The CRLF cases of a finish, each with `core.autocrlf` off and on (#1810).

use super::*;

fn with_crlf(text: &str) -> String {
    text.replace('\n', "\r\n")
}

fn set_autocrlf(repo: &Repository, on: bool) {
    repo.config()
        .unwrap()
        .set_str("core.autocrlf", if on { "true" } else { "false" })
        .unwrap();
}

/// Runs one CRLF case once with `core.autocrlf` off and once on, each in a vault of its own.
fn each_autocrlf(name: &str, case: impl Fn(&Path, &Repository, bool)) {
    for on in [false, true] {
        let (dir, repo) = init(&format!("{name}-{on}"));
        set_autocrlf(&repo, on);
        case(&dir, &repo, on);
    }
}

#[test]
fn a_crlf_note_that_conflicts_reports_mine_with_its_endings() {
    each_autocrlf("crlf-conflict", |dir, repo, on| {
        commit(dir, repo, &[("a.md", Some(BASE))], "init");
        on_branch(dir, repo, "claude/x", &[("a.md", Some(THEIRS))]);
        let mine = with_crlf(&BASE.replace("one", "uno"));
        fs::write(dir.join("a.md"), &mine).unwrap();
        let out = finish(
            dir,
            repo,
            &[note("a.md", vec![accept(0), accept(1)])],
            false,
        )
        .unwrap();
        assert_eq!(out.conflicts.len(), 1, "autocrlf {on}");
        assert_eq!(
            out.conflicts[0].mine.as_deref(),
            Some(mine.as_str()),
            "autocrlf {on}"
        );
        assert_eq!(
            out.conflicts[0].branch.as_deref(),
            Some(THEIRS),
            "autocrlf {on}"
        );
        assert!(
            out.applied.is_empty() && out.commit.is_none(),
            "autocrlf {on}"
        );
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), mine);
    });
}

#[test]
fn a_crlf_note_removed_on_the_branch_is_deleted_when_accepted() {
    each_autocrlf("crlf-delete", |dir, repo, on| {
        commit(dir, repo, &[("a.md", Some(BASE))], "init");
        on_branch(dir, repo, "claude/x", &[("a.md", None)]);
        fs::write(dir.join("a.md"), with_crlf(BASE)).unwrap();
        let out = finish(dir, repo, &[note("a.md", vec![accept(0)])], false).unwrap();
        if on {
            // The endings are not a change: the note is unchanged since the base and goes.
            assert!(out.conflicts.is_empty(), "{:?}", out.conflicts);
            assert_eq!(out.applied, vec!["a.md"]);
            assert!(!dir.join("a.md").exists());
        } else {
            // The file differs from the blob by its endings: it is not deleted behind the user's back.
            assert_eq!(out.conflicts.len(), 1);
            assert_eq!(
                out.conflicts[0].mine.as_deref(),
                Some(with_crlf(BASE).as_str())
            );
            assert_eq!(out.conflicts[0].branch, None);
            assert!(out.applied.is_empty());
            assert_eq!(
                fs::read_to_string(dir.join("a.md")).unwrap(),
                with_crlf(BASE)
            );
        }
    });
}

#[test]
fn a_note_with_mixed_endings_merges_and_keeps_its_endings_per_autocrlf() {
    each_autocrlf("crlf-mixed", |dir, repo, on| {
        commit(dir, repo, &[("a.md", Some(BASE))], "init");
        let seven = BASE.replace("seven", "SEVEN");
        on_branch(dir, repo, "claude/x", &[("a.md", Some(&seven))]);
        fs::write(
            dir.join("a.md"),
            "one\r\ntwo\nthree\nfour\nfive\nsix\nseven\n",
        )
        .unwrap();
        let out = finish(dir, repo, &[note("a.md", vec![accept(0)])], false).unwrap();
        assert!(
            out.conflicts.is_empty(),
            "autocrlf {on}: {:?}",
            out.conflicts
        );
        let want = if on {
            // The LF lines of a note with CRLF are read as CRLF: the whole note is written in CRLF.
            with_crlf(&seven)
        } else {
            // Without autocrlf the file is merged as it is: its one CRLF line stays.
            "one\r\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n".to_string()
        };
        assert_eq!(
            fs::read_to_string(dir.join("a.md")).unwrap(),
            want,
            "autocrlf {on}"
        );
    });
}

#[test]
fn a_committed_crlf_blob_keeps_its_endings_per_autocrlf() {
    for on in [false, true] {
        // The blob is committed without autocrlf: with it on, Git would store the CRLF as LF.
        let (dir, repo) = init(&format!("crlf-blob-{on}"));
        commit(&dir, &repo, &[("a.md", Some(&with_crlf(BASE)))], "init");
        on_branch(
            &dir,
            &repo,
            "claude/x",
            &[("a.md", Some(&with_crlf(THEIRS)))],
        );
        set_autocrlf(&repo, on);
        let out = finish(
            &dir,
            &repo,
            &[note("a.md", vec![accept(0), accept(1)])],
            false,
        )
        .unwrap();
        assert!(
            out.conflicts.is_empty(),
            "autocrlf {on}: {:?}",
            out.conflicts
        );
        assert_eq!(out.applied, vec!["a.md"], "autocrlf {on}");
        assert_eq!(
            fs::read_to_string(dir.join("a.md")).unwrap(),
            with_crlf(THEIRS),
            "autocrlf {on}"
        );
        assert_eq!(
            committed(&repo, "a.md"),
            Some(with_crlf(THEIRS)),
            "autocrlf {on}"
        );
    }
}
