//! A triggered run takes the lock of the vault for its Git steps (#1658): it waits for the holder
//! and then runs, or is refused with the busy error after the timeout; the script itself runs
//! without the lock.

use super::*;
use crate::git::lock::{probe, with_vault_lock, VAULT_BUSY};

fn run(fx: &Fx, file: &str) -> Ended {
    let sha = fx.info(SCRIPT).sha256;
    run_triggered(
        &fx.ctx(),
        SCRIPT,
        "inbox",
        &sha,
        file,
        DEFAULT_PREFIX,
        T0,
        &AtomicBool::new(false),
    )
}

fn arrived(fx: &Fx, rel: &str) {
    fs::write(fx.vault().join(rel), "# A\n").unwrap();
}

#[test]
fn a_trigger_run_during_a_held_lock_is_refused_with_the_busy_error() {
    let fx = Fx::new();
    fx.trust_trigger(SCRIPT);
    arrived(&fx, "inbox/a.md");
    let head = fx.head();
    let holder = probe::hold(&fx.vault());

    let ended = probe::with_timeout(Duration::from_millis(50), || run(&fx, "inbox/a.md"));

    assert_eq!(ended.status, "refused");
    assert!(!ended.busy, "the vault, not the script, is busy");
    let reason = ended.reason.unwrap();
    assert!(reason.starts_with(VAULT_BUSY), "{reason}");
    assert!(fx.calls().is_empty(), "the script did not run");
    assert!(fx.branches().is_empty());
    assert_eq!(fx.head(), head);
    drop(holder);
}

#[test]
fn a_trigger_run_during_a_held_lock_waits_and_then_runs() {
    let fx = Arc::new(Fx::new());
    fx.trust_trigger(SCRIPT);
    arrived(&fx, "inbox/a.md");
    let holder = probe::hold(&fx.vault());

    let bg = Arc::clone(&fx);
    let running = std::thread::spawn(move || run(&bg, "inbox/a.md"));
    std::thread::sleep(Duration::from_millis(100));
    assert!(!running.is_finished(), "it ran while the lock was held");
    assert!(fx.branches().is_empty());
    drop(holder);

    let ended = running.join().unwrap();
    assert_eq!(ended.status, "ok", "{ended:?}");
    let branch = ended.branch.unwrap();
    assert_eq!(fx.branches(), [branch]);
    assert_eq!(fx.calls().len(), 1);
}

#[test]
fn the_script_runs_without_the_lock() {
    let fx = Arc::new(Fx::new());
    let started = fx.root.join("started");
    let release = fx.root.join("release");
    fx.behave(&format!(
        "touch '{}'\nwhile [ ! -e '{}' ]; do sleep 0.02; done\nprintf 'x\\n' > inbox/out.md\n{ANSWER}",
        started.display(),
        release.display()
    ));
    fx.trust_trigger(SCRIPT);
    arrived(&fx, "inbox/a.md");

    let bg = Arc::clone(&fx);
    let running = std::thread::spawn(move || run(&bg, "inbox/a.md"));
    fx.wait_for("the script to start", || started.exists());
    // A sync could take the lock now.
    assert_eq!(
        with_vault_lock(&fx.vault(), Duration::from_millis(10), || Ok(1)),
        Ok(1)
    );
    fs::write(&release, "").unwrap();

    let ended = running.join().unwrap();
    assert_eq!(ended.status, "ok", "{ended:?}");
    assert!(ended.branch.is_some());
}
