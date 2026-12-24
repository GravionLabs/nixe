//! Lets a test run code at a point of the pull, as a save of a note does while a sync runs.

use std::cell::RefCell;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Point {
    /// The remote branch was fetched.
    Fetched,
    /// One local commit was replayed on the remote branch.
    Replayed,
}

type Hook = Box<dyn FnMut(Point)>;

thread_local! {
    static HOOK: RefCell<Option<Hook>> = const { RefCell::new(None) };
}

/// Runs `f` with `hook` called at every point that a pull on this thread reaches.
pub(super) fn with<T>(hook: impl FnMut(Point) + 'static, f: impl FnOnce() -> T) -> T {
    HOOK.with(|h| *h.borrow_mut() = Some(Box::new(hook)));
    let out = f();
    HOOK.with(|h| *h.borrow_mut() = None);
    out
}

pub(super) fn reached(point: Point) {
    HOOK.with(|h| {
        if let Some(hook) = h.borrow_mut().as_mut() {
            hook(point);
        }
    });
}
