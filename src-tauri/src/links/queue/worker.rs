//! Makes the copies of one note: what its address answers with and each format of it.

use std::panic::{self, AssertUnwindSafe};
use std::path::Path;

use super::copies::{add_reader_text, link_kind, note_in_place, store, LinkKind};
use super::{Fetcher, Format, FormatState, Job, Queue, Worker, READER, WAS_FILE, WAS_PAGE};
use crate::links::{archive, fetch, note};
use crate::scripts::sha256_hex;

/// What the address of a job answers with.
enum Answer {
    Page(String),
    /// A PDF or an image, which is the page itself; `suffix` as in `<stem>.<suffix>`.
    File {
        bytes: Vec<u8>,
        suffix: String,
    },
}

impl Queue {
    /// One note: a failure of any kind, also a panic, ends as `unavailable`, never as a stuck
    /// `queued`.
    pub(super) fn run(&self, job: Job, worker: &Worker) {
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.make(&job, worker)));
        if outcome.is_err() {
            log::error!("link archive: {}: the worker failed", job.note);
            let left: Vec<String> = self
                .states(&job.root)
                .get(&job.note)
                .map(|e| {
                    e.formats
                        .iter()
                        .filter(|(_, s)| **s == FormatState::Queued)
                        .map(|(f, _)| f.clone())
                        .collect()
                })
                .unwrap_or_default();
            for format in left {
                self.set(&job, &format, Err("the archive worker failed".into()));
            }
        }
    }

    fn make(&self, job: &Job, worker: &Worker) {
        // A note that is gone gets nothing: no fetch, no render, no file.
        // Nor does a page that does not answer: the webview would render its error page over the
        // old copy.
        let answer = note_in_place(job).and_then(|(path, text)| {
            let kind = link_kind(&text, |name| self.is_print(job, &path, name));
            answer(job, kind, worker.fetcher)
        });
        let html = match answer {
            Ok(Answer::Page(html)) => html,
            Ok(Answer::File { bytes, suffix }) => return self.keep_file(job, &suffix, &bytes),
            Err(why) => return self.fail(job, &why),
        };
        if job.formats.iter().any(|f| f == READER) {
            let result = note::reader_markdown(&html, &job.url)
                .and_then(|markdown| add_reader_text(job, &markdown));
            self.set(job, READER, result);
        }
        if job.formats.iter().any(|f| f == archive::HTML) {
            let result = archive::inline_page(&html, &job.url, worker.fetcher)
                .and_then(|copy| store(job, "html", copy.as_bytes()));
            self.set(job, archive::HTML, result);
        }
        let rendered: Vec<Format> = job
            .formats
            .iter()
            .filter_map(|f| Format::from_setting(f))
            .collect();
        if rendered.is_empty() && !job.reader {
            return;
        }
        let Some(renderer) = worker.renderer else {
            for format in rendered {
                let why = format!(
                    "the {} archive is made by the desktop app only",
                    format.name()
                );
                self.set(job, format.name(), Err(why));
            }
            return;
        };
        // The webview waits for the page at most 30 s, then for each format at most 60 s; the
        // DOM for the reader text comes from the same load.
        let rendered_page = renderer.render(&job.url, &rendered, job.reader);
        if let Some(dom) = rendered_page.dom {
            match dom {
                Ok(html) => {
                    if let Err(why) = note::reader_markdown(&html, &job.url)
                        .and_then(|markdown| add_reader_text(job, &markdown))
                    {
                        log::warn!("link archive: {}: no reader text: {why}", job.note);
                    }
                }
                Err(e) => log::warn!("link archive: {}: no reader text: {e}", job.note),
            }
        }
        for (format, result) in rendered_page.files {
            let result = result.map_err(|e| e.to_string()).and_then(|bytes| {
                store(job, format.extension(), &bytes)?;
                if matches!(format, Format::Pdf) {
                    self.record_print(job, &bytes);
                }
                Ok(())
            });
            self.set(job, format.name(), result);
        }
    }

    /// Remembers that the PDF `bytes` is the print of a page.
    fn record_print(&self, job: &Job, bytes: &[u8]) {
        let print = Some(sha256_hex(bytes));
        self.update(&job.root, &job.note, |notes| {
            if let Some(entry) = notes.get_mut(&job.note) {
                entry.print = print;
            }
        });
    }

    /// Whether the copy `entry` that the note at `path` lists was printed by the queue of this
    /// device. Told by the content, so it holds after the note was renamed.
    fn is_print(&self, job: &Job, path: &Path, entry: &str) -> bool {
        let Ok(bytes) = std::fs::read(path.with_file_name(entry)) else {
            return false;
        };
        let hash = sha256_hex(&bytes);
        self.states(&job.root)
            .values()
            .any(|e| e.print.as_ref() == Some(&hash))
    }

    /// No format of the job could be made.
    fn fail(&self, job: &Job, why: &str) {
        for format in &job.formats {
            self.set(job, format, Err(why.to_string()));
        }
    }

    /// The address is a PDF or an image: the file is the only copy, as in a clip, and the formats
    /// of a page do not apply.
    fn keep_file(&self, job: &Job, suffix: &str, bytes: &[u8]) {
        if let Err(why) = store(job, suffix, bytes) {
            return self.fail(job, &why);
        }
        self.update(&job.root, &job.note, |notes| {
            if let Some(entry) = notes.get_mut(&job.note) {
                entry.formats.retain(|f, _| !job.formats.contains(f));
            }
        });
    }
}

/// The page of the clip, else what the address answers with now.
fn answer(job: &Job, kind: LinkKind, fetcher: Fetcher) -> Result<Answer, String> {
    if let Some(html) = &job.html {
        return Ok(Answer::Page(html.clone()));
    }
    let page = fetcher(&job.url)?;
    if let Some(extension) = fetch::file_extension(page.content_type.as_deref()) {
        if page.bytes.len() as u64 > fetch::MAX_FILE_BYTES {
            return Err(format!(
                "the file is larger than {} MiB",
                fetch::MAX_FILE_BYTES / (1024 * 1024)
            ));
        }
        if extension == "pdf" && kind == LinkKind::Page {
            // It would replace the print, and the next print would then replace the file.
            return Err(WAS_PAGE.into());
        }
        return Ok(Answer::File {
            bytes: page.bytes,
            suffix: match extension {
                "pdf" => "pdf".into(),
                other => format!("file.{other}"),
            },
        });
    }
    if kind == LinkKind::File {
        return Err(WAS_FILE.into());
    }
    let html = fetch::decode(&page.bytes, page.content_type.as_deref());
    if html.trim().is_empty() {
        return Err("the page is empty".into());
    }
    Ok(Answer::Page(html))
}
