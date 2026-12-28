//! What is queued: saved, asked for again or left by the last run, and the order of the work.

use std::collections::BTreeMap;
use std::path::Path;

use serde_yaml_ng::Value as Yaml;

use super::copies::frontmatter_of;
use super::state::load;
use super::{Deferred, Entry, FormatState, Job, Queue, Worker, READER, STATE_FILE};
use crate::links::cards::has_reader_text;
use crate::links::url;
use crate::vault::config::Config;
use crate::write;

impl Queue {
    /// Queues the copies of a note that was just saved: every format is `queued` at once.
    pub fn enqueue(&self, deferred: Deferred) {
        let job = Job {
            root: deferred.root,
            note: deferred.note,
            url: deferred.url,
            formats: deferred.formats,
            html: deferred.html,
            reader: deferred.reader,
        };
        let queued = (self.clock)().to_rfc3339();
        self.update(&job.root, &job.note, |notes| {
            let entry = notes.entry(job.note.clone()).or_insert_with(|| Entry {
                url: job.url.clone(),
                queued: queued.clone(),
                formats: BTreeMap::new(),
                print: None,
            });
            entry.url = job.url.clone();
            entry.queued = queued;
            for format in &job.formats {
                entry.formats.insert(format.clone(), FormatState::Queued);
            }
        });
        self.push(job);
    }

    /// Archives the link note `note` (below the canonical `root`) again: queues the formats of
    /// `links.archive`, and the reader text when the note has none. Returns what it queued.
    pub fn again(&self, root: &Path, note: &str) -> Result<Vec<String>, String> {
        let plain = Path::new(note)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)));
        if !plain {
            return Err(format!("not a note of the vault: {note}"));
        }
        let path = root.join(note);
        write::write_root(Some(root), None, &path)?;
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{note}: {e}"))?;
        let url = frontmatter_of(&text)
            .and_then(|m| m.get("url").and_then(Yaml::as_str).map(url::normalize))
            .filter(|u| url::is_url(u))
            .ok_or_else(|| format!("{note} has no web address"))?;
        let mut formats = Config::load(root).links_archive();
        if !has_reader_text(&text) {
            formats.push(READER.into());
        }
        if !formats.is_empty() {
            self.enqueue(Deferred {
                root: root.to_path_buf(),
                note: note.to_string(),
                url,
                formats: formats.clone(),
                html: None,
                reader: false,
            });
        }
        Ok(formats)
    }

    /// Takes up the `queued` formats of every vault that an earlier run left, the oldest note
    /// first, and returns how many notes it queued.
    pub fn resume(&self) -> usize {
        let Ok(dirs) = std::fs::read_dir(self.app_data.join("vault")) else {
            return 0;
        };
        let mut jobs: Vec<(String, Job)> = Vec::new();
        let _files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        for dir in dirs.flatten() {
            let path = dir.path().join(STATE_FILE);
            let Some(state) = load(&path) else {
                continue;
            };
            for (note, entry) in state.notes {
                let formats: Vec<String> = entry
                    .formats
                    .iter()
                    .filter(|(_, s)| **s == FormatState::Queued)
                    .map(|(f, _)| f.clone())
                    .collect();
                if formats.is_empty() {
                    continue;
                }
                jobs.push((
                    entry.queued,
                    Job {
                        root: state.root.clone(),
                        note,
                        url: entry.url,
                        formats,
                        html: None,
                        reader: false,
                    },
                ));
            }
        }
        drop(_files);
        jobs.sort_by(|a, b| a.0.cmp(&b.0));
        let count = jobs.len();
        for (_, job) in jobs {
            log::info!("link archive: {} taken up again", job.note);
            self.push(job);
        }
        count
    }

    /// Makes the copies of the next note; false when nothing is queued.
    #[cfg(test)]
    pub fn run_next(&self, worker: &Worker) -> bool {
        let job = self
            .jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pop_front();
        match job {
            Some(job) => {
                self.run(job, worker);
                true
            }
            None => false,
        }
    }

    /// Works until nothing is queued (tests drain the queue with it).
    #[cfg(test)]
    pub fn run_until_idle(&self, worker: &Worker) {
        while self.run_next(worker) {}
    }

    /// Waits for the next note and makes its copies; the loop of the worker thread.
    pub fn work(&self, worker: &Worker) -> ! {
        loop {
            let job = {
                let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
                loop {
                    match jobs.pop_front() {
                        Some(job) => break job,
                        None => jobs = self.wake.wait(jobs).unwrap_or_else(|e| e.into_inner()),
                    }
                }
            };
            self.run(job, worker);
        }
    }

    pub(super) fn push(&self, job: Job) {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push_back(job);
        self.wake.notify_one();
    }
}
