//! The composer on the files of a vault: planning from the disk and writing a plan.

use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use super::{plan_extract, plan_merge, Change, Plan, What};
use crate::vault::relink::{link_format, relative_to};
use crate::write::{self, Again, Rewritten};

impl Plan {
    fn content_of(&self, path: &str) -> Option<&str> {
        self.writes
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, c)| c.as_str())
    }
}

/// Reads a note by its vault-relative path.
type Read<'a> = dyn Fn(&str) -> Option<String> + 'a;

/// Makes a plan from the texts a `Read` returns.
type Planner = Box<dyn Fn(&Read) -> Result<Plan, String>>;

/// A plan made from the disk, and the way to make it again from other texts.
pub(super) struct OnDisk {
    plan: Plan,
    again: Planner,
}

impl OnDisk {
    fn new(
        root: &Path,
        again: impl Fn(&Read) -> Result<Plan, String> + 'static,
    ) -> Result<Self, String> {
        let reads = RefCell::new(HashMap::new());
        let mut plan = again(&|path| {
            let text = read_note(root, path)?;
            reads.borrow_mut().insert(path.to_string(), text.clone());
            Some(text)
        })?;
        plan.reads = reads.into_inner();
        Ok(Self {
            plan,
            again: Box::new(again),
        })
    }

    /// The plan when `path` holds `now` and every other note what was read.
    fn replan(
        &self,
        reads: &HashMap<String, String>,
        path: &str,
        now: &str,
    ) -> Result<Plan, String> {
        (self.again)(&|p| {
            if p == path {
                Some(now.to_string())
            } else {
                reads.get(p).cloned()
            }
        })
    }
}

// ---------------------------------------------------------------------------------------------
// On disk
// ---------------------------------------------------------------------------------------------

fn read_note(root: &Path, path: &str) -> Option<String> {
    String::from_utf8(fs::read(root.join(path)).ok()?).ok()
}

fn rel(root: &Path, path: &str) -> Result<String, String> {
    relative_to(root, Path::new(path)).ok_or_else(|| format!("not a path of the vault: {path}"))
}

fn candidates(
    files: &[String],
    source: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Vec<String> {
    referrers(&[source.to_string()]).unwrap_or_else(|| files.to_vec())
}

/// What `extract` would change; writes nothing.
pub fn preview_extract(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    Ok(
        plan_extract_on_disk(root, source, what, target, embed, referrers)?
            .plan
            .changes,
    )
}

pub(super) fn plan_extract_on_disk(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<OnDisk, String> {
    let (source, target) = (rel(root, source)?, rel(root, target)?);
    let files = crate::vault::list_vault_files(root);
    let found = candidates(&files, &source, referrers);
    let format = link_format(root);
    let what = what.clone();
    OnDisk::new(root, move |read| {
        let mut files = files.clone();
        // A new target that somebody else has created meanwhile is appended to.
        if !files.contains(&target) && read(&target).is_some() {
            files.push(target.clone());
        }
        plan_extract(&files, format, &source, &what, &target, embed, &found, read)
    })
}

/// Moves the text into the target note and leaves a link or an embed. Returns the notes changed.
pub fn extract(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let plan = plan_extract_on_disk(root, source, what, target, embed, referrers)?;
    apply(root, plan)
}

/// What `merge` would change; writes nothing.
pub fn preview_merge(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    Ok(plan_merge_on_disk(root, source, target, referrers)?
        .plan
        .changes)
}

pub(super) fn plan_merge_on_disk(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<OnDisk, String> {
    let (source, target) = (rel(root, source)?, rel(root, target)?);
    let files = crate::vault::list_vault_files(root);
    let found = candidates(&files, &source, referrers);
    let format = link_format(root);
    OnDisk::new(root, move |read| {
        plan_merge(&files, format, &source, &target, &found, read)
    })
}

/// Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`.
pub fn merge(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let plan = plan_merge_on_disk(root, source, target, referrers)?;
    apply(root, plan)
}

/// Writes one planned note. `done` holds the notes written before it: a new plan has to give
/// them the same text. Returns the text written, `None` when the note needs no write any more.
fn write_note(
    root: &Path,
    planned: &OnDisk,
    reads: &mut HashMap<String, String>,
    done: &[(String, String)],
    path: &str,
    content: &str,
) -> Result<Option<String>, String> {
    let abs = root.join(path);
    if let Some(dir) = abs.parent().filter(|d| !d.exists()) {
        crate::fileops::create_dir(root, dir).map_err(String::from)?;
    }
    let mut used = content.to_string();
    let mut seen = None;
    let again = |now: &str| {
        let Ok(next) = planned.replan(reads, path, now) else {
            return Again::Skip;
        };
        if done.iter().any(|(p, c)| next.content_of(p) != Some(c)) {
            return Again::Skip;
        }
        seen = Some(now.to_string());
        match next.content_of(path) {
            Some(next) => {
                used = next.to_string();
                Again::Write(used.clone())
            }
            None => Again::Keep,
        }
    };
    let read = reads.get(path).map(String::as_str);
    match write::rewrite_text_file(root, &abs, read, content, again)? {
        Rewritten::Skipped => Err(write::skipped(path)),
        Rewritten::Kept => Ok(None),
        Rewritten::Written => {
            if let Some(now) = seen {
                reads.insert(path.to_string(), now);
            }
            Ok(Some(used))
        }
    }
}

/// Moves the merged note to `.trash/`. When it changed since it was read, the target first gets
/// the new text; when that is not possible, the note stays.
fn trash_merged(
    root: &Path,
    planned: &OnDisk,
    reads: &HashMap<String, String>,
    done: &[(String, String)],
    source: &str,
) -> Result<(), String> {
    let now = read_note(root, source);
    if let Some(now) = now.filter(|now| reads.get(source) != Some(now)) {
        let next = planned.replan(reads, source, &now)?;
        // The first write is the target, the only one that holds the text of the source.
        let first = planned.plan.writes.first().map(|(path, _)| path);
        let Some((target, written)) = done.first().filter(|(path, _)| Some(path) == first) else {
            return Err(write::skipped(source));
        };
        let content = next
            .content_of(target)
            .ok_or_else(|| write::skipped(source))?;
        write::replace_text_file(root, &root.join(target), written, content)
            .map_err(|_| write::skipped(source))?;
        if read_note(root, source) != Some(now) {
            return Err(write::skipped(source));
        }
    }
    crate::fileops::trash_path(root, &root.join(source))?;
    Ok(())
}

/// Writes the planned texts in one burst, the target first: when that fails nothing else is
/// touched. A later failure is reported after the rest was done, so no text is lost.
pub(super) fn apply(root: &Path, planned: OnDisk) -> Result<Vec<Change>, String> {
    let mut reads = planned.plan.reads.clone();
    let mut done: Vec<(String, String)> = Vec::new();
    let mut failed = Vec::new();
    for (i, (path, content)) in planned.plan.writes.iter().enumerate() {
        match write_note(root, &planned, &mut reads, &done, path, content) {
            Ok(Some(written)) => done.push((path.clone(), written)),
            Ok(None) => {}
            Err(e) if i == 0 => return Err(e),
            Err(e) => failed.push(e),
        }
    }
    // The text is in the target now, so a failed link rewrite does not hold back the trash.
    if let Some(source) = &planned.plan.trash {
        if let Err(e) = trash_merged(root, &planned, &reads, &done, source) {
            failed.push(e);
        }
    }
    if failed.is_empty() {
        Ok(planned.plan.changes)
    } else {
        Err(format!(
            "done, but not everything could be updated: {}",
            failed.join("; ")
        ))
    }
}
