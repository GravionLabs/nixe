//! The replay of a pull: the local commits on the remote branch, in memory, where a conflict
//! keeps both versions. It touches no branch, index or file of the working tree (#1830).

use std::path::Path;

use git2::{AnnotatedCommit, Index, IndexEntry, RebaseOptions, Repository, Signature};

#[cfg(test)]
use super::probe;
use super::Stamp;

/// Replays the commits `upstream..branch` onto `onto` in memory and returns the last new commit
/// (`onto` when there is none) and the paths that conflicted and kept both versions
/// (`keep_both`). A commit whose change is already there is skipped, as `git rebase` does. No
/// branch, index or file of the working tree changes.
pub(super) fn replay(
    repo: &Repository,
    branch: &AnnotatedCommit<'_>,
    upstream: &AnnotatedCommit<'_>,
    onto: &AnnotatedCommit<'_>,
    stamp: &Stamp,
) -> Result<(git2::Oid, Vec<String>), git2::Error> {
    let mut opts = RebaseOptions::new();
    opts.inmemory(true);
    let mut rebase = repo.rebase(Some(branch), Some(upstream), Some(onto), Some(&mut opts))?;
    let sig = repo
        .signature()
        .or_else(|_| Signature::now("Nixe", "nixe@localhost"))?;
    let mut tip = onto.id();
    let mut conflicts = Vec::new();
    while let Some(op) = rebase.next() {
        op?;
        let mut index = rebase.inmemory_index()?;
        if index.has_conflicts() {
            keep_both(repo, &mut index, stamp, &mut conflicts)?;
        }
        match rebase.commit(None, &sig, None) {
            Ok(id) => tip = id,
            Err(e) if e.code() == git2::ErrorCode::Applied => {}
            Err(e) => return Err(e),
        }
        #[cfg(test)]
        probe::reached(probe::Point::Replayed);
    }
    Ok((tip, conflicts))
}

/// Resolves every conflict of the index of a replayed step: the remote side ("ours" while
/// rebasing) stays at the path, the local side ("theirs") becomes the copy. A side that
/// deleted the file is restored from the common ancestor as the copy, so the edit stays.
fn keep_both(
    repo: &Repository,
    index: &mut Index,
    stamp: &Stamp,
    conflicts: &mut Vec<String>,
) -> Result<(), git2::Error> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("the repository has no working directory"))?
        .to_path_buf();
    let entries: Vec<_> = index.conflicts()?.collect::<Result<_, _>>()?;
    for c in entries {
        let path_bytes = [&c.our, &c.their, &c.ancestor]
            .into_iter()
            .flatten()
            .map(|e| e.path.clone())
            .next()
            .ok_or_else(|| git2::Error::from_str("a conflict without a path"))?;
        let rel = String::from_utf8(path_bytes)
            .map_err(|_| git2::Error::from_str("a conflicting path is not UTF-8"))?;
        // (the entry that stays at the path, the blob of the copy)
        let (kept, copy) = match (c.our.as_ref(), c.their.as_ref()) {
            (Some(our), Some(their)) => (our, their.id),
            (Some(our), None) => (our, ancestor_or(&c, our.id)),
            (None, Some(their)) => (their, ancestor_or(&c, their.id)),
            (None, None) => {
                index.conflict_remove(Path::new(&rel))?;
                continue;
            }
        };
        let file_name = Path::new(&rel)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&rel);
        let parent = Path::new(&rel).parent().unwrap_or_else(|| Path::new(""));
        let mut copy_rel = parent.join(crate::conflict::copy_name(
            file_name,
            &stamp.date,
            &stamp.device,
        ));
        let mut n = 1;
        while workdir.join(&copy_rel).exists() || index.get_path(&copy_rel, 0).is_some() {
            n += 1;
            copy_rel = parent.join(crate::conflict::copy_name(
                file_name,
                &stamp.date,
                &format!("{} {n}", stamp.device),
            ));
        }
        index.conflict_remove(Path::new(&rel))?;
        for (rel_path, id) in [(Path::new(&rel), kept.id), (copy_rel.as_path(), copy)] {
            let path = rel_path.to_string_lossy().replace('\\', "/").into_bytes();
            // Without the flags: they hold the conflict stage.
            index.add(&IndexEntry {
                id,
                path,
                flags: 0,
                flags_extended: 0,
                ..copied(kept)
            })?;
        }
        conflicts.push(rel);
    }
    Ok(())
}

/// `IndexEntry` is not `Clone`.
fn copied(e: &IndexEntry) -> IndexEntry {
    IndexEntry {
        ctime: e.ctime,
        mtime: e.mtime,
        dev: e.dev,
        ino: e.ino,
        mode: e.mode,
        uid: e.uid,
        gid: e.gid,
        file_size: e.file_size,
        id: e.id,
        flags: e.flags,
        flags_extended: e.flags_extended,
        path: e.path.clone(),
    }
}

fn ancestor_or(c: &git2::IndexConflict, fallback: git2::Oid) -> git2::Oid {
    c.ancestor.as_ref().map_or(fallback, |a| a.id)
}
