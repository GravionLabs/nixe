//! The state of the index as the frontend sees it.

use serde::Serialize;

/// `state` is `idle` (no vault), `scanning`, `ready` or `error`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IndexStatus {
    pub state: String,
    pub done: usize,
    pub total: usize,
    pub notes: usize,
    pub error: Option<String>,
    /// Why the vault is not watched: changes made outside the app are not picked up.
    pub unwatched: Option<String>,
}

impl IndexStatus {
    pub fn idle() -> Self {
        IndexStatus {
            state: "idle".into(),
            done: 0,
            total: 0,
            notes: 0,
            error: None,
            unwatched: None,
        }
    }
}

#[derive(Default)]
pub(super) struct Tracked {
    pub(super) generation: u64,
    pub(super) status: Option<IndexStatus>,
    /// Why the vault of the latest `index_start` is not watched.
    pub(super) unwatched: Option<String>,
}

impl Tracked {
    /// Keeps `status`, with the state of the watcher, as the current one.
    pub(super) fn publish(&mut self, mut status: IndexStatus) -> IndexStatus {
        status.unwatched.clone_from(&self.unwatched);
        self.status = Some(status.clone());
        status
    }

    /// The status after a rescan of the watcher; `None` while the scan of `index_start` runs,
    /// which reports for itself.
    pub(super) fn rescanned(&mut self, outcome: Result<usize, String>) -> Option<IndexStatus> {
        if self.status.as_ref().is_some_and(|s| s.state == "scanning") {
            return None;
        }
        Some(self.publish(finished(outcome)))
    }
}

/// The status of a finished scan: the number of notes, or why it failed.
pub(super) fn finished(outcome: Result<usize, String>) -> IndexStatus {
    match outcome {
        Ok(notes) => IndexStatus {
            state: "ready".into(),
            notes,
            ..IndexStatus::idle()
        },
        Err(e) => IndexStatus {
            state: "error".into(),
            error: Some(e),
            ..IndexStatus::idle()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scanning() -> IndexStatus {
        IndexStatus {
            state: "scanning".into(),
            ..IndexStatus::idle()
        }
    }

    #[test]
    fn every_status_says_that_the_vault_is_not_watched() {
        let mut tracked = Tracked {
            unwatched: Some("limit reached".into()),
            ..Tracked::default()
        };
        assert_eq!(
            tracked.publish(scanning()).unwatched.as_deref(),
            Some("limit reached")
        );
        let ready = tracked.publish(finished(Ok(3)));
        assert_eq!(ready.unwatched.as_deref(), Some("limit reached"));
        tracked.unwatched = None;
        assert_eq!(tracked.publish(finished(Ok(3))).unwatched, None);
    }

    #[test]
    fn a_rescan_leaves_the_status_of_a_running_scan() {
        let mut tracked = Tracked::default();
        tracked.publish(scanning());
        assert_eq!(tracked.rescanned(Ok(1)), None);
        tracked.publish(finished(Ok(1)));
        assert_eq!(tracked.rescanned(Ok(2)).unwrap().notes, 2);
        let failed = tracked.rescanned(Err("broken".into())).unwrap();
        assert_eq!(failed.state, "error");
        assert_eq!(failed.error.as_deref(), Some("broken"));
    }
}
