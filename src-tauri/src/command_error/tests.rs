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
    assert_eq!(c("/x/a.md: no such file or folder"), ErrorCode::NotFound);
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
        code_of("the repository has no remote named origin"),
        ErrorCode::NoRemote
    );
    assert_eq!(code_of("no upstream configured"), ErrorCode::NoRemote);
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
    assert_eq!(
        code_of("rebase stopped by a conflict in a.md"),
        ErrorCode::Conflict
    );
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
fn the_source_texts_of_the_core_still_classify() {
    assert_eq!(
        crate::gitclone::CANCELLED,
        ErrorCode::Cancelled.as_str(),
        "the clone cancel text is the code name"
    );
}
