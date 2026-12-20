//! The errors of a sync carry their code from the source (#1676): no word of a message or of a
//! path in it is read as another code.

use super::*;

#[test]
fn a_sync_without_a_repository_or_a_remote_carries_its_code() {
    let store = credentials::MemoryStore::default();
    let plain = tmp("no-repo");
    let error = sync_vault(&plain, Some(&ident()), &store).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotARepository, "{error}");
    let local = tmp("no-remote");
    crate::git::init_vault(&local, None, Some(&ident())).unwrap();
    let error = sync_vault(&local, Some(&ident()), &store).unwrap_err();
    assert_eq!(error.code, ErrorCode::NoRemote, "{error}");
}

#[test]
fn an_unreachable_remote_is_network_by_the_class_of_the_error() {
    let net = git2::Error::new(
        git2::ErrorCode::GenericError,
        git2::ErrorClass::Net,
        "failed to resolve address for Projects/Network plan.md",
    );
    assert_eq!(err(net).code, ErrorCode::Network);
    // Our own text without a class is never read for a word.
    let own = git2::Error::from_str("Projects/Network plan.md could not be read");
    assert_eq!(err(own).code, ErrorCode::Unknown);
}

#[test]
fn a_push_the_server_refuses_is_push_rejected_with_its_ref() {
    let refused = git2::Error::from_str("push-rejected:refs/heads/main: network policy conflict");
    let error = err(refused);
    assert_eq!(error.code, ErrorCode::PushRejected);
    assert_eq!(error.params["ref"], "refs/heads/main");
    assert_eq!(error.params["message"], "network policy conflict");
}
