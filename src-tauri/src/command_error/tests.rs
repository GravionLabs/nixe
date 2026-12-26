use super::*;

fn code_of(raw: &str) -> ErrorCode {
    CommandError::classify(raw).code
}

#[test]
fn every_code_has_a_distinct_name() {
    let names: std::collections::BTreeSet<_> = ErrorCode::ALL.iter().map(|c| c.as_str()).collect();
    assert_eq!(names.len(), ErrorCode::ALL.len());
}

#[test]
fn serialises_as_code_params_detail() {
    let json = serde_json::to_value(CommandError::classify("auth-failed:github.com")).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "code": "auth-failed",
            "params": { "host": "github.com" },
            "detail": "auth-failed:github.com"
        })
    );
}

#[test]
fn a_network_error_with_an_os_error_is_network() {
    for raw in [
        "https://x: io: Connection refused (os error 111)",
        "operation timed out (os error 110)",
    ] {
        assert_eq!(code_of(raw), ErrorCode::Network, "{raw}");
    }
}

#[test]
fn an_io_error_is_write_failed_or_read_failed_for_a_read() {
    let raw = "a.pdf: Is a directory (os error 21)";
    assert_eq!(CommandError::classify(raw).code, ErrorCode::WriteFailed);
    assert_eq!(CommandError::read(raw).code, ErrorCode::ReadFailed);
}

#[test]
fn auth_required_carries_the_host() {
    let e = CommandError::classify("auth-required:ghe.example.com");
    assert_eq!(e.code, ErrorCode::AuthRequired);
    assert_eq!(e.params["host"], "ghe.example.com");
}

#[test]
fn auth_failed_carries_the_host() {
    let e = CommandError::classify("auth-failed:github.com");
    assert_eq!(e.code, ErrorCode::AuthFailed);
    assert_eq!(e.params["host"], "github.com");
}

#[test]
fn a_refused_push_carries_the_ref_and_the_server_message() {
    let raw = "push-rejected:refs/heads/main: protected branch hook declined, network policy";
    let e = CommandError::classify(raw);
    assert_eq!(e.code, ErrorCode::PushRejected);
    assert_eq!(e.params["ref"], "refs/heads/main");
    assert_eq!(
        e.params["message"],
        "protected branch hook declined, network policy"
    );
    assert_eq!(e.detail, raw);
}

#[test]
fn a_refused_push_without_a_message_keeps_the_ref() {
    let e = CommandError::classify("push-rejected:refs/heads/main");
    assert_eq!(e.code, ErrorCode::PushRejected);
    assert_eq!(e.params["ref"], "refs/heads/main");
    assert_eq!(e.params["message"], "");
}

#[test]
fn file_errors() {
    let c = code_of;
    assert_eq!(c("outside the vault: /x/a.md"), ErrorCode::OutsideVault);
    assert_eq!(
        c("a.md: Permission denied (os error 13)"),
        ErrorCode::NoPermission
    );
    assert_eq!(c("not allowed to write: /x/a.txt"), ErrorCode::NoPermission);
    assert_eq!(
        c("a.md: Access is denied. (os error 5)"),
        ErrorCode::NoPermission
    );
    assert_eq!(
        c("Projects/Network plan.md: no such file or folder"),
        ErrorCode::NotFound
    );
    assert_eq!(
        c("a.md: No such file or directory (os error 2)"),
        ErrorCode::NotFound
    );
    assert_eq!(c("already exists: /x/a.md"), ErrorCode::AlreadyExists);
    assert_eq!(c("not a file name: a/b"), ErrorCode::InvalidName);
    assert_eq!(c("invalid note name: a/b"), ErrorCode::InvalidName);
    assert_eq!(
        c("a.md: Is a directory (os error 21)"),
        ErrorCode::WriteFailed
    );
    assert_eq!(
        CommandError::read("a.md: Is a directory (os error 21)").code,
        ErrorCode::ReadFailed
    );
    assert_eq!(c("something odd"), ErrorCode::Unknown);
}

#[test]
fn already_exists_prefix_carries_the_path() {
    let e = CommandError::classify("already exists: /x/a.md");
    assert_eq!(e.params["path"], "/x/a.md");
}

#[test]
fn no_remote() {
    assert_eq!(
        code_of("remote 'origin' does not exist"),
        ErrorCode::NoRemote
    );
    assert_eq!(
        code_of("no upstream configured for branch 'main'"),
        ErrorCode::NoRemote
    );
}

#[test]
fn network() {
    assert_eq!(
        code_of("failed to resolve address for github.com"),
        ErrorCode::Network
    );
    assert_eq!(code_of("operation timed out"), ErrorCode::Network);
}

#[test]
fn a_network_prefix_wins_over_the_words_after_it() {
    assert_eq!(
        code_of("network: the remote did not answer"),
        ErrorCode::Network
    );
}

#[test]
fn a_busy_vault_is_vault_busy_also_with_words_of_another_code() {
    for raw in [
        "vault-busy: another Git action of the vault is still running, try again",
        "vault-busy: the sync timed out waiting for a conflict",
    ] {
        let e = CommandError::classify(raw);
        assert_eq!(e.code, ErrorCode::VaultBusy, "{raw}");
        assert_eq!(e.detail, raw);
    }
    assert_eq!(
        serde_json::to_value(CommandError::classify("vault-busy: x")).unwrap()["code"],
        "vault-busy"
    );
}

#[test]
fn a_failed_repair_is_repair_failed_with_its_reason_also_with_words_of_another_code() {
    let raw = "repair-failed: HEAD is detached and continues no branch; network conflict";
    let e = CommandError::classify(raw);
    assert_eq!(e.code, ErrorCode::RepairFailed);
    assert_eq!(
        e.params.get("reason").map(String::as_str),
        Some("HEAD is detached and continues no branch; network conflict")
    );
    assert_eq!(e.detail, raw);
    assert_eq!(
        serde_json::to_value(CommandError::classify("repair-failed: x")).unwrap()["code"],
        "repair-failed"
    );
}

#[test]
fn repository_missing() {
    assert_eq!(
        code_of(crate::vault::profile::REPOSITORY_MISSING),
        ErrorCode::RepositoryMissing
    );
}

#[test]
fn conflict() {
    assert_eq!(code_of("1 conflict prevents checkout"), ErrorCode::Conflict);
}

#[test]
fn not_a_repository() {
    assert_eq!(
        code_of("the vault is not a Git repository"),
        ErrorCode::NotARepository
    );
    assert_eq!(
        code_of("could not find repository at '/x'"),
        ErrorCode::NotARepository
    );
}

#[test]
fn nothing_to_save() {
    assert_eq!(code_of("nothing to commit"), ErrorCode::NothingToSave);
}

#[test]
fn no_author() {
    assert_eq!(
        code_of("config value 'user.name' was not found"),
        ErrorCode::NoAuthor
    );
}

#[test]
fn sign_in_errors() {
    let e = CommandError::classify("client-id-missing:ghe.example.com");
    assert_eq!(e.code, ErrorCode::ClientIdMissing);
    assert_eq!(e.params["host"], "ghe.example.com");
    assert_eq!(code_of(device::EXPIRED), ErrorCode::SignInExpired);
    assert_eq!(code_of(device::DENIED), ErrorCode::SignInDenied);
    assert_eq!(
        code_of("network error during the sign-in"),
        ErrorCode::Network
    );
}

#[test]
fn no_vault() {
    assert_eq!(code_of("no vault is open"), ErrorCode::NoVault);
}

#[test]
fn cancelled() {
    assert_eq!(code_of("cancelled"), ErrorCode::Cancelled);
}

#[test]
fn invalid_url() {
    assert_eq!(
            code_of("only https urls of github.com or a configured host, without credentials, are supported"),
            ErrorCode::InvalidUrl
        );
}

#[test]
fn target_missing() {
    assert_eq!(
        code_of("the target folder does not exist"),
        ErrorCode::TargetMissing
    );
}

#[test]
fn already_exists_carries_the_path() {
    let e = CommandError::classify("/home/a/notes already exists");
    assert_eq!(e.code, ErrorCode::AlreadyExists);
    assert_eq!(e.params["path"], "/home/a/notes");
}

#[test]
fn token_empty() {
    assert_eq!(code_of("the token is empty"), ErrorCode::TokenEmpty);
}

#[test]
fn unknown_keeps_the_raw_text() {
    let e = CommandError::classify("something odd happened");
    assert_eq!(e.code, ErrorCode::Unknown);
    assert!(e.params.is_empty());
    assert_eq!(e.detail, "something odd happened");
}

#[test]
fn a_text_that_names_a_path_with_the_word_network_is_no_network_error() {
    for raw in [
        "Projects/Network plan.md has no changes to discard",
        "Projects/Network plan.md does not exist in HEAD~1",
        "cannot undo \"rename: Projects/Network plan.md -> Projects/Plan.md\"",
    ] {
        assert_eq!(code_of(raw), ErrorCode::Unknown, "{raw}");
    }
    assert_eq!(
        code_of("Projects/Network plan.md: Is a directory (os error 21)"),
        ErrorCode::WriteFailed
    );
}

#[test]
fn no_word_of_a_path_or_a_note_is_read_as_a_code() {
    for raw in [
        "Notes/resolved conflict.md has no changes to discard",
        "Remote work/not done.md does not exist in HEAD~1",
        "Upstream/Offline DNS.md has no changes to discard",
        "Timeouts/Connect.md has no changes to discard",
        "Big/too large.md has no changes to discard",
    ] {
        assert_eq!(code_of(raw), ErrorCode::Unknown, "{raw}");
    }
}

fn git_error(class: git2::ErrorClass, code: git2::ErrorCode, message: &str) -> git2::Error {
    git2::Error::new(code, class, message)
}

#[test]
fn a_libgit2_error_is_coded_by_its_class_and_code_not_its_message() {
    use git2::{ErrorClass as Class, ErrorCode as Git};
    let net = CommandError::git(&git_error(
        Class::Net,
        Git::GenericError,
        "failed to resolve address for github.com",
    ));
    assert_eq!(net.code, ErrorCode::Network);
    assert_eq!(net.detail, "failed to resolve address for github.com");
    let tree = CommandError::git(&git_error(
        Class::Tree,
        Git::NotFound,
        "the path 'Projects/Network plan.md' does not exist in the given tree",
    ));
    assert_eq!(tree.code, ErrorCode::Unknown);
    let checkout = CommandError::git(&git_error(
        Class::Checkout,
        Git::Conflict,
        "1 conflict prevents checkout",
    ));
    assert_eq!(checkout.code, ErrorCode::Conflict);
    let open = CommandError::git(&git_error(
        Class::Repository,
        Git::NotFound,
        "could not find repository at '/x/Network'",
    ));
    assert_eq!(open.code, ErrorCode::NotARepository);
    let net = CommandError::git(&git_error(
        Class::Net,
        Git::GenericError,
        "failed to resolve address for github.com",
    ));
    assert_eq!(net.code, ErrorCode::Network);
    let timeout = CommandError::git(&git_error(Class::Http, Git::Timeout, "timed out"));
    assert_eq!(timeout.code, ErrorCode::Network);
}

#[test]
fn a_git_error_of_a_server_that_answered_is_no_network_error() {
    use git2::{ErrorClass as Class, ErrorCode as Git};
    let answers = [
        (
            Class::Http,
            Git::GenericError,
            "unexpected http status code: 403",
        ),
        (
            Class::Http,
            Git::GenericError,
            "unexpected http status code: 404",
        ),
        (
            Class::Http,
            Git::GenericError,
            "unexpected http status code: 502",
        ),
        (
            Class::Http,
            Git::Auth,
            "remote authentication required but no callback set",
        ),
        (Class::Ssh, Git::Auth, "Failed to authenticate SSH session"),
    ];
    for (class, code, message) in answers {
        let e = CommandError::git(&git_error(class, code, message));
        assert_eq!(e.code, ErrorCode::Unknown, "{message}");
        assert_eq!(e.detail, message);
    }
}

#[test]
fn an_io_error_is_coded_by_its_kind_and_names_the_path() {
    use std::io::{Error, ErrorKind};
    let path = std::path::Path::new("Projects/Network plan.md");
    let io = |kind: ErrorKind| CommandError::io(path, &Error::from(kind), ErrorCode::WriteFailed);
    assert_eq!(io(ErrorKind::NotFound).code, ErrorCode::NotFound);
    assert_eq!(
        io(ErrorKind::PermissionDenied).code,
        ErrorCode::NoPermission
    );
    let exists = io(ErrorKind::AlreadyExists);
    assert_eq!(exists.code, ErrorCode::AlreadyExists);
    assert_eq!(exists.params["path"], "Projects/Network plan.md");
    let other = io(ErrorKind::TimedOut);
    assert_eq!(other.code, ErrorCode::WriteFailed);
    assert!(
        other.detail.starts_with("Projects/Network plan.md: "),
        "{other}"
    );
    assert_eq!(
        CommandError::io(path, &Error::from(ErrorKind::Other), ErrorCode::ReadFailed).code,
        ErrorCode::ReadFailed
    );
}

#[test]
fn a_coded_error_keeps_its_code_when_prefixed_and_gives_its_text_to_a_string() {
    let e = CommandError::coded(ErrorCode::NoAuthor, "no author: set user.name")
        .prefixed("could not commit before the undo: ");
    assert_eq!(e.code, ErrorCode::NoAuthor);
    assert_eq!(
        String::from(e),
        "could not commit before the undo: no author: set user.name"
    );
}

#[test]
fn the_size_limits_of_the_modules_are_still_write_failed() {
    for raw in [
        "settings too large",
        "note too large: /x/a.md",
        "PDF too large (limit 200 MB)",
        "/x/plugin/main.js: too large",
        "not a regular file: /x/a.md",
    ] {
        assert_eq!(code_of(raw), ErrorCode::WriteFailed, "{raw}");
    }
}

#[test]
fn the_source_texts_of_the_core_still_classify() {
    assert_eq!(
        crate::gitclone::CANCELLED,
        ErrorCode::Cancelled.as_str(),
        "the clone cancel text is the code name"
    );
}

#[test]
fn a_failed_transfer_libgit2_files_under_the_os_is_network() {
    use git2::{ErrorClass as Class, ErrorCode as Git};
    for message in [
        "SSL error: syscall failure: Resource temporarily unavailable",
        "failed to send request: The operation timed out",
        "failed to receive response: The operation timed out",
        "failed to read data: The operation timed out",
    ] {
        let error = CommandError::git(&git_error(Class::Os, Git::GenericError, message));
        assert_eq!(error.code, ErrorCode::Network, "{message}");
    }
    let file = CommandError::git(&git_error(
        Class::Os,
        Git::GenericError,
        "failed to read file 'failed to read data.md'",
    ));
    assert_eq!(file.code, ErrorCode::Unknown);
}

/// The operations and the replacement turn the refused commit into its text.
#[test]
fn a_commit_refused_by_an_unfinished_merge_keeps_its_code_as_text() {
    let sentence = crate::git::UNFINISHED_MERGE;
    for raw in [
        sentence.to_owned(),
        format!("could not commit before the rename: {sentence}"),
        format!("could not commit before the replacement: {sentence}"),
    ] {
        assert_eq!(code_of(&raw), ErrorCode::UnfinishedMerge, "{raw}");
    }
    assert_eq!(code_of(&format!("note: {sentence}")), ErrorCode::Unknown);
}

#[test]
fn a_failed_proxy_is_named_as_an_error_of_git_and_as_text() {
    let text = crate::gitsync::proxy::failed("http://me:pw@proxy:8080", "proxy returned 403: no");
    for error in [
        CommandError::git(&git2::Error::from_str(&text)),
        CommandError::classify(&text),
    ] {
        assert_eq!(error.code, ErrorCode::ProxyFailed, "{error}");
        assert_eq!(error.params["proxy"], "http://proxy:8080");
        assert!(!error.detail.contains("pw"), "{error}");
    }
}
